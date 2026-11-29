// P2 · collection goals and CSV import.
import {
  state,
  t,
  e,
  f,
  icon,
  api,
  href,
  action,
  label,
  select,
  field,
  input,
  modal,
  close,
  toast,
  pageHead,
  anchor,
  empty,
  bar,
  pct,
  date,
} from './ui.js';

const MODE = () => ({
  base: [t('Základní set', 'Base set'), t('Karty do tištěného počtu, bez tajných rarit', 'Cards up to the printed count, no secret rares')],
  cards: [t('Všechny karty', 'Every card'), t('Každá karta edice v libovolném tisku', 'Every card of the set in any printing')],
  master: [t('Master set', 'Master set'), t('Každý doložený tisk každé karty', 'Every documented printing of every card')],
  custom: [t('Vlastní výběr', 'Custom'), t('Jen vybrané varianty, třeba Reverse a Poké Ball', 'Only chosen variants, e.g. Reverse and Poké Ball')],
});
const errors = {
  variants_required: ['Vyberte aspoň jednu variantu.', 'Pick at least one variant.'],
  too_many_goals: ['Cílů může být nejvýš 50.', 'You can keep up to 50 goals.'],
  unknown_columns: [
    'V hlavičce chybí sloupce s názvem nebo číslem karty.',
    'The header has no column with a card name or number.',
  ],
  too_many_rows: ['Soubor má víc než 20 000 řádků.', 'The file has more than 20,000 rows.'],
  empty_csv: ['Soubor je prázdný.', 'The file is empty.'],
  import_closed: ['Import už byl dokončen nebo zrušen.', 'This import is already finished or cancelled.'],
  album_exists: ['Album s tímto názvem už máte.', 'You already have that binder.'],
};
const say = (err) =>
  errors[err.message] ? t(...errors[err.message]) : t('Akci se nepodařilo dokončit', 'Could not complete the action') + ' (' + err.message + ')';
const fail = (form, err) => {
  const out = form?.querySelector('.form-error');
  if (out) out.textContent = say(err);
  else toast(say(err), { tone: 'error' });
};
const go = (name, q) => {
  const h = href(name, q);
  if (location.hash === h) return false;
  location.hash = h;
  return true;
};
const printLabel = (p) =>
  p ? p.name + ' · ' + p.set_code + ' ' + p.number + ' · ' + [p.variant, p.edition].filter(Boolean).join(' · ') : '';

/* ---------- Goals ---------- */
function goalCard(g) {
  const unit = g.unit === 'printings' ? t('tisků', 'printings') : t('karet', 'cards');
  return anchor(
    'v2-goal',
    { id: g.id },
    '<span class="v2-goal-top"><span><b>' +
      e(g.name) +
      '</b><small>' +
      e([MODE()[g.mode][0], g.set?.code, g.album].filter(Boolean).join(' · ')) +
      '</small></span><span class="v2-goal-pct">' +
      pct(g.owned, g.total) +
      '</span></span>' +
      bar(g.owned, g.total, g.name) +
      '<small class="muted">' +
      f(g.owned) +
      ' / ' +
      f(g.total) +
      ' ' +
      unit +
      (g.missingTotal ? ' · ' + t('chybí ', 'missing ') + f(g.missingTotal) : ' · ' + t('hotovo', 'complete')) +
      '</small>',
    'panel v2-goal',
  );
}
export async function goalsView() {
  const goals = await api('v2/goals');
  return (
    pageHead({
      eyebrow: 'V2',
      title: t('Cíle sbírky', 'Collection goals'),
      sub: e(
        t(
          'Sledujte základní set, master set nebo jen vybrané varianty. Cíl může platit pro celou sbírku nebo jedno album.',
          'Track a base set, a master set or only chosen variants, for the whole collection or a single binder.',
        ),
      ),
      actions: action('v2-goal-new', label('plus', t('Nový cíl', 'New goal')), 'btn btn-primary'),
    }) +
    (goals.length
      ? '<div class="v2-goal-grid">' + goals.map(goalCard).join('') + '</div>'
      : empty(
          t('Zatím žádný cíl', 'No goals yet'),
          t('Vyberte edici a jak ji chcete mít kompletní.', 'Pick a set and how complete you want it.'),
          action('v2-goal-new', label('plus', t('Nový cíl', 'New goal')), 'btn btn-primary'),
          'star',
        ))
  );
}
export async function goalView(q) {
  const g = await api('v2/goal?id=' + encodeURIComponent(q.id || ''));
  const byCard = g.unit === 'cards';
  return (
    pageHead({
      back: ['v2-goals', {}, t('Cíle sbírky', 'Collection goals')],
      eyebrow: e(MODE()[g.mode][0] + (g.album ? ' · ' + g.album : '')),
      title: g.name,
      sub: e(MODE()[g.mode][1] + (g.variants.length ? ': ' + g.variants.join(', ') : '')),
      actions:
        anchor('cards', { set: g.set.id }, t('Otevřít edici', 'Open set'), 'btn btn-secondary') +
        action('v2-goal-remove', t('Smazat cíl', 'Delete goal'), 'btn btn-ghost', 'data-id="' + g.id + '"'),
    }) +
    '<section class="panel"><div class="v2-goal-top"><span><b>' +
    f(g.owned) +
    ' / ' +
    f(g.total) +
    '</b><small>' +
    (byCard ? t('karet', 'cards') : t('tisků', 'printings')) +
    '</small></span><span class="v2-goal-pct">' +
    pct(g.owned, g.total) +
    '</span></div>' +
    bar(g.owned, g.total, g.name) +
    '</section><section class="panel"><div class="panel-head"><h2>' +
    t('Chybí', 'Missing') +
    ' · ' +
    f(g.missingTotal) +
    '</h2></div>' +
    (g.missing.length
      ? '<div class="list">' +
        g.missing
          .map((m) =>
            anchor(
              'card',
              { id: m.card_id },
              '<span class="row-icon v2-num">' +
                e(m.number) +
                '</span><span class="row-main"><span class="row-title">' +
                e(m.name) +
                '</span><span class="row-sub">' +
                e([m.variant, m.edition, m.rarity].filter(Boolean).join(' · ')) +
                '</span></span>' +
                icon('right', 18),
              'row',
            ),
          )
          .join('') +
        (g.missingTotal > g.missing.length ? '<p class="muted">' + t('Zobrazeno prvních ', 'Showing the first ') + f(g.missing.length) + '.</p>' : '') +
        '</div>'
      : empty(t('Cíl je splněný', 'Goal complete'), t('Gratulujeme!', 'Congratulations!'), '', 'star')) +
    '</section>'
  );
}
function goalForm() {
  const sets = state.opts?.sets || [];
  const series = [...new Set(sets.map((s) => s.series))];
  const setSelect =
    '<span class="select"><select name="set" required aria-label="' +
    t('Edice', 'Set') +
    '"><option value="">' +
    t('Vyberte edici', 'Choose a set') +
    '</option>' +
    series
      .map(
        (sr) =>
          '<optgroup label="' +
          e(sr) +
          '">' +
          sets
            .filter((s) => s.series === sr)
            .map((s) => '<option value="' + e(s.id) + '">' + e(s.name + ' (' + s.code + ')') + '</option>')
            .join('') +
          '</optgroup>',
      )
      .join('') +
    '</select>' +
    icon('down', 16) +
    '</span>';
  const modes = Object.entries(MODE())
    .map(
      ([k, [name, hint]], i) =>
        '<label class="choice"><input type="radio" name="mode" value="' +
        k +
        '"' +
        (i === 0 ? ' checked' : '') +
        '><span><b>' +
        e(name) +
        '</b><small>' +
        e(hint) +
        '</small></span></label>',
    )
    .join('');
  modal(
    '<form data-form="v2-goal" class="form-grid">' +
      field(t('Edice', 'Set'), setSelect) +
      '<div class="choice-group v2-modes">' +
      modes +
      '</div><div data-v2-variants hidden></div>' +
      field(
        t('Album', 'Binder'),
        select('album', (state.opts?.albums || []).map((a) => [a.id, a.name]), '', t('Celá sbírka', 'Whole collection')),
      ) +
      field(t('Název (nepovinné)', 'Name (optional)'), input('name', 'text', 'maxlength="80"')) +
      '<p class="form-error" role="alert"></p><div class="sheet-foot"><button class="btn btn-primary btn-lg">' +
      t('Vytvořit cíl', 'Create goal') +
      '</button></div></form>',
    { title: t('Nový cíl sbírky', 'New collection goal') },
  );
}
async function refreshVariants(form) {
  const box = form.querySelector('[data-v2-variants]');
  const set = form.set.value;
  const custom = form.querySelector('input[name="mode"]:checked')?.value === 'custom';
  box.hidden = !(custom && set);
  if (!custom || !set) return;
  box.innerHTML = '<div class="sk sk-line"></div>';
  const o = await api('v2/goal-options?set=' + encodeURIComponent(set));
  box.innerHTML =
    '<span class="field-label">' +
    t('Varianty', 'Variants') +
    '</span><div class="chip-row">' +
    o.variants
      .map(
        (v) =>
          '<label class="chip v2-check"><input type="checkbox" name="variants" value="' +
          e(v.variant) +
          '"' +
          (['Reverse', 'Poké Ball', 'Master Ball'].includes(v.variant) ? ' checked' : '') +
          '> ' +
          e(v.variant) +
          ' <small>' +
          f(v.n) +
          '</small></label>',
      )
      .join('') +
    '</div>';
}

/* ---------- Import ---------- */
export async function importView(q) {
  if (q.id) return importDetail(q);
  const list = await api('v2/imports');
  return (
    pageHead({
      eyebrow: 'V2',
      title: t('Import sbírky', 'Import a collection'),
      sub: e(
        t(
          'Nahrajte CSV z Collectr, Dex, Cardmarketu, TCGplayeru nebo vlastní tabulku. Před zápisem uvidíte, co se spárovalo.',
          'Upload a CSV from Collectr, Dex, Cardmarket, TCGplayer or your own spreadsheet. You review the matches before anything is saved.',
        ),
      ),
      actions: '<a class="btn btn-ghost" href="/api/v2/export?format=csv" download>' + icon('download', 18) + '<span>' + t('Export CSV', 'Export CSV') + '</span></a>',
    }) +
    '<section class="panel"><form data-form="v2-import" class="form-grid">' +
    field(
      t('Soubor CSV', 'CSV file'),
      input('file', 'file', 'accept=".csv,.tsv,.txt,text/csv,text/plain" required'),
      t('Hlavička musí obsahovat aspoň název nebo číslo karty. Rozpozná se oddělovač , ; i tabulátor.', 'The header needs at least a card name or number column. Comma, semicolon and tab are recognised.'),
    ) +
    '<p class="form-error" role="alert"></p><div><button class="btn btn-primary">' +
    icon('upload', 18) +
    '<span>' +
    t('Nahrát a spárovat', 'Upload and match') +
    '</span></button></div></form></section>' +
    '<section class="panel"><div class="panel-head"><h2>' +
    t('Poslední importy', 'Recent imports') +
    '</h2></div>' +
    (list.length
      ? '<div class="list">' +
        list
          .map((i) =>
            anchor(
              'v2-import',
              { id: i.id },
              '<span class="row-main"><span class="row-title">' +
                e(i.filename || 'CSV') +
                ' · ' +
                e(i.format) +
                '</span><span class="row-sub">' +
                e(
                  date(i.created) +
                    ' · ' +
                    f(i.rows) +
                    ' ' +
                    t('řádků', 'rows') +
                    (i.state === 'committed' ? ' · ' + t('zapsáno', 'saved') + ' ' + f(i.report?.copies || 0) + ' ' + t('kusů', 'copies') : ' · ' + t('čeká na kontrolu', 'awaiting review')),
                ) +
                '</span></span>' +
                icon('right', 18),
              'row',
            ),
          )
          .join('') +
        '</div>'
      : '<p class="muted">' + t('Zatím žádný import.', 'No imports yet.') + '</p>') +
    '</section>'
  );
}
const STATUS = () => ({
  matched: [t('Spárováno', 'Matched'), 'ok'],
  ambiguous: [t('K rozhodnutí', 'Needs a choice'), 'warn'],
  unmatched: [t('Nenalezeno', 'Not found'), ''],
  skipped: [t('Vynecháno', 'Skipped'), ''],
});
const REASON = () => ({
  language: t('jazyk mimo anglický katalog', 'language outside the English catalogue'),
  card: t('karta v edici nenalezena', 'card not found in the set'),
  set: t('edice nenalezena', 'set not found'),
  number: t('chybí číslo karty', 'no card number'),
  name: t('jméno nesedí s číslem', 'name does not match the number'),
  variant: t('nejasná varianta', 'unclear variant'),
  quantity: t('neplatný počet', 'invalid quantity'),
  by_user: t('upraveno ručně', 'fixed by hand'),
  assumed_variant: t('základní tisk', 'base printing'),
});
async function importDetail(q) {
  const v = await api('v2/import?id=' + encodeURIComponent(q.id) + (q.status ? '&status=' + q.status : '') + (q.page ? '&page=' + q.page : ''));
  const c = (s) => v.counts[s]?.rows || 0;
  const open = v.state === 'preview';
  const chips = Object.entries(STATUS())
    .map(([s, [name, cls]]) =>
      anchor('v2-import', { id: v.id, status: s }, e(name) + ' · ' + f(c(s)), 'chip ' + cls + (v.status === s ? ' is-active' : '')),
    )
    .join('');
  const cols = Object.entries(v.columns)
    .map(([k, i]) => k + ' ← ' + (v.header[i] || i))
    .join(' · ');
  const rows = v.rows
    .map((r) => {
      const raw = r.raw;
      const what = [raw.name, raw.set || raw.setCode, raw.number, raw.variant, raw.lang && raw.lang !== 'en' ? raw.lang.toUpperCase() : ''].filter(Boolean).join(' · ');
      const fix =
        open && r.status !== 'matched'
          ? '<span class="v2-fix">' +
            (r.candidates.length
              ? select('import-fix', r.candidates.map((p) => [p.id, printLabel(p)]), '', t('Vyberte tisk', 'Choose printing'), t('Tisk', 'Printing'), 'data-n="' + r.n + '"')
              : '') +
            (r.status !== 'skipped' ? action('v2-import-skip', t('Vynechat', 'Skip'), 'btn btn-sm btn-ghost', 'data-n="' + r.n + '"') : '') +
            '</span>'
          : '';
      return (
        '<div class="row v2-import-row"><span class="row-icon v2-num">' +
        r.n +
        '</span><span class="row-main"><span class="row-title">' +
        e(what || '—') +
        ' <small class="muted">× ' +
        f(r.qty) +
        '</small></span><span class="row-sub">' +
        e(STATUS()[r.status][0] + (r.reason ? ' · ' + (REASON()[r.reason] || r.reason) : '') + (r.printing ? ' → ' + printLabel(r.printing) : '')) +
        '</span>' +
        fix +
        '</span></div>'
      );
    })
    .join('');
  const albums = (state.opts?.albums || []).map((a) => [a.id, a.name]);
  const commit = open
    ? '<section class="panel"><form data-form="v2-import-commit" class="form-grid"><input type="hidden" name="id" value="' +
      v.id +
      '"><div class="v2-pair">' +
      field(t('Do alba', 'Into binder'), select('album', albums, '', t('Nové album pro import', 'New binder for this import'))) +
      field(t('Měna nákupních cen', 'Purchase price currency'), select('currency', [['CZK', 'CZK'], ['EUR', 'EUR'], ['USD', 'USD']], v.currency)) +
      '</div><p class="muted">' +
      e(
        t(
          'Zapíše se ' + f(v.counts.matched?.copies || 0) + ' kusů ze spárovaných řádků. Stav, cena, datum a jazyk se uloží ke kusům.',
          f(v.counts.matched?.copies || 0) + ' copies from matched rows will be added. Condition, price, date and language are kept per copy.',
        ),
      ) +
      '</p><p class="form-error" role="alert"></p><div class="v2-form-more"><button class="btn btn-primary"' +
      (c('matched') ? '' : ' disabled') +
      '>' +
      t('Zapsat do sbírky', 'Add to collection') +
      '</button>' +
      action('v2-import-cancel', t('Zrušit import', 'Cancel import'), 'btn btn-ghost', 'data-id="' + v.id + '"') +
      '</div></form></section>'
    : v.report
      ? '<section class="panel"><p><b>' +
        t('Hotovo: ', 'Done: ') +
        f(v.report.copies) +
        ' ' +
        t('kusů zapsáno', 'copies added') +
        '</b>' +
        (v.report.described ? ' · ' + f(v.report.described) + ' ' + t('s údaji', 'with details') : '') +
        '</p>' +
        anchor('collection', { album: v.report.album }, t('Otevřít album', 'Open binder'), 'btn btn-secondary') +
        '</section>'
      : '';
  return (
    pageHead({
      back: ['v2-import', {}, t('Import sbírky', 'Import a collection')],
      eyebrow: e(v.format),
      title: v.filename || t('Import CSV', 'CSV import'),
      sub: e(t('Rozpoznané sloupce: ', 'Detected columns: ') + cols),
    }) +
    commit +
    '<section class="panel"><div class="chip-row v2-status">' +
    chips +
    '</div>' +
    (rows
      ? '<div class="list">' + rows + '</div>'
      : '<p class="muted">' + (v.status ? t('V této skupině nic není.', 'Nothing in this group.') : t('Vše je spárované.', 'Everything is matched.')) + '</p>') +
    (v.rows.length === 50 ? anchor('v2-import', { id: v.id, status: v.status || 'ambiguous', page: v.page + 1 }, t('Další řádky', 'More rows'), 'btn btn-ghost') : '') +
    '</section>'
  );
}
async function upload(file) {
  const text = await file.text();
  if (text.length > 30000000) throw new Error('too_large');
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const header = lines.shift();
  // ~1.5 MB per request keeps the JSON body far below the server limit.
  let id = null,
    chunk = [],
    size = 0;
  const send = async () => {
    if (!chunk.length) return;
    const v = await api('v2/import', { id: id || undefined, filename: file.name, text: header + '\n' + chunk.join('\n') });
    id = v.id;
    chunk = [];
    size = 0;
  };
  let quoted = false;
  for (const line of lines) {
    chunk.push(line);
    size += line.length + 1;
    // Never split inside a quoted cell that spans lines.
    for (const ch of line) if (ch === '"') quoted = !quoted;
    if (!quoted && size > 1500000) await send();
  }
  await send();
  return id;
}

/* ---------- Hooks ---------- */
export const collectActions = {
  'v2-goal-new': () => goalForm(),
  'v2-goal-remove': async (btn, app) => {
    if (!(await app.ask(t('Smazat tento cíl? Sbírka zůstane beze změny.', 'Delete this goal? Your collection stays unchanged.'), t('Smazat', 'Delete'), true))) return;
    await api('v2/goal-remove', { id: Number(btn.dataset.id) });
    toast(t('Cíl smazán', 'Goal deleted'));
    go('v2-goals', {});
  },
  'v2-import-skip': async (btn, app) => {
    await api('v2/import-resolve', { id: Number(app.route().q.id), n: Number(btn.dataset.n), printing: null });
    await app.refresh();
  },
  'v2-import-cancel': async (btn, app) => {
    if (!(await app.ask(t('Zrušit tento import? Do sbírky se nic nezapíše.', 'Cancel this import? Nothing is added.'), t('Zrušit import', 'Cancel import'), true))) return;
    await api('v2/import-cancel', { id: Number(btn.dataset.id) });
    go('v2-import', {});
  },
};
export const collectForms = {
  'v2-goal': async (b, form) => {
    try {
      const variants = new FormData(form).getAll('variants');
      const { id } = await api('v2/goal', { set: b.set, mode: b.mode, variants, album: b.album ? Number(b.album) : undefined, name: b.name || undefined });
      close();
      toast(t('Cíl vytvořen', 'Goal created'));
      go('v2-goal', { id });
    } catch (err) {
      fail(form, err);
    }
  },
  'v2-import': async (b, form) => {
    try {
      if (!b.file?.size) throw new Error('empty_csv');
      const id = await upload(b.file);
      go('v2-import', { id });
    } catch (err) {
      fail(form, err);
    }
  },
  'v2-import-commit': async (b, form, app) => {
    try {
      const r = await api('v2/import-commit', { id: Number(b.id), album: b.album ? Number(b.album) : undefined, currency: b.currency });
      state.opts = await api('options');
      toast(t('Zapsáno ', 'Added ') + f(r.copies) + t(' kusů', ' copies'));
      await app.refresh();
    } catch (err) {
      fail(form, err);
    }
  },
};
export function collectChange(el, app) {
  const form = el.closest('form[data-form="v2-goal"]');
  if (form && (el.name === 'set' || el.name === 'mode')) {
    refreshVariants(form).catch(() => {});
    return true;
  }
  if (el.name === 'import-fix' && el.value) {
    api('v2/import-resolve', { id: Number(app.route().q.id), n: Number(el.dataset.n), printing: el.value })
      .then(() => app.refresh())
      .catch((err) => toast(say(err), { tone: 'error' }));
    return true;
  }
  return false;
}
