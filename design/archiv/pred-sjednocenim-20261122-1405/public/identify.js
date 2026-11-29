import {
  state,
  t,
  e,
  f,
  api,
  icon,
  pageHead,
  field,
  empty,
  select,
  anchor,
  label,
  source,
  photo,
  section,
  pager,
} from './ui.js';

const title = () => t('K přiřazení', 'To assign');
const reason = (key) =>
  ({
    set: t('Ověřit edici', 'Verify set'),
    card: t('Ověřit kartu', 'Verify card'),
    variant: t('Ověřit tisk', 'Verify printing'),
    language: t('Ověřit jazyk', 'Verify language'),
  })[key] || '';
const key = (row) => ({
  source_card: row.source_card,
  source_variant: row.source_variant,
  source_lang: row.source_lang,
});
const printLabel = (p) => [p.variant, p.edition].filter(Boolean).join(' · ');
const searchBox = (value, placeholder) =>
  '<label class="searchbox">' +
  icon('search', 18) +
  '<input class="input" type="search" name="q" maxlength="120" enterkeyhint="search" placeholder="' +
  e(placeholder) +
  '" value="' +
  e(value) +
  '"></label>';

export async function unidentifiedView(q) {
  if (q.source_card) return editor(q);
  const data = await api('unidentified?' + new URLSearchParams(q));
  return (
    pageHead({
      title: title(),
      sub: f(data.copies) + ' ' + t('kusů čeká na určení tisku', 'copies await a printing'),
      back: ['profile', {}, t('Profil', 'Profile')],
    }) +
    '<form class="toolbar" data-form="identify-filter" style="margin-bottom:16px">' +
    searchBox(q.q, t('Název, edice, číslo nebo tisk', 'Name, set, number or printing')) +
    '<button class="btn btn-secondary" aria-label="' +
    t('Hledat', 'Search') +
    '">' +
    icon('search', 18) +
    '</button></form>' +
    (data.rows.length
      ? '<section class="panel flush list">' +
        data.rows
          .map((row) =>
            anchor(
              'unidentified',
              { ...key(row), filter: q.q, from: data.page },
              '<span class="row-main"><span class="row-title">' + e(row.name) + '</span><span class="row-sub">' + e([row.set_name, row.number, row.label].filter(Boolean).join(' · ')) + '</span></span><span class="row-end"><span class="chip warn">' + reason(row.reason) + ' · ' + f(row.remaining) + '×</span>' + icon('right', 18) + '</span>',
              'row',
            ),
          )
          .join('') +
        '</section>'
      : empty(
          q.q ? t('Nic neodpovídá', 'No matches') : t('Vše je přiřazené', 'Everything is assigned'),
          q.q ? t('Zkuste jiný název nebo edici.', 'Try another name or set.') : t('Fronta je prázdná.', 'The queue is empty.'),
          '',
          q.q ? 'search' : 'check',
        )) +
    pager('unidentified', { q: q.q }, data.page, data.pages)
  );
}

async function editor(q) {
  const row = await api('unidentified-item?' + new URLSearchParams(key(q)));
  const back = ['unidentified', { q: q.filter, page: q.from }, title()];
  if (!row.remaining) return pageHead({ title: row.name, back }) + empty(t('Položka už je přiřazená', 'This entry is already assigned'), '', '', 'check');
  const context = { ...key(row), filter: q.filter, from: q.from };
  const inputName = q.q ?? row.name;
  const sourceBox =
    '<section class="panel"><span class="eyebrow">TCG Collector</span><h2>' +
    e(row.name) +
    '</h2><p class="muted">' +
    e([row.set_name, row.number, row.label].filter(Boolean).join(' · ')) +
    '</p><div class="chip-row" style="margin-top:12px"><span class="chip warn">' +
    reason(row.reason) +
    '</span><span class="chip">' +
    f(row.remaining) +
    '×</span></div>' +
    (row.review_cs ? '<p class="fineprint" style="margin-top:12px">' + e(t(row.review_cs, row.review_en)) + '</p>' : '') +
    '<p style="margin-top:12px">' +
    source(row.url, t('Původní záznam', 'Original entry')) +
    '</p>' +
    (row.target_card && !q.target
      ? '<div style="margin-top:12px">' + anchor('unidentified', { ...context, target: row.target_card }, label('wand', t('Navržená karta', 'Suggested card')), 'btn btn-soft btn-sm') + '</div>'
      : '') +
    '</section>';
  let body = '';
  if (q.target) {
    const card = await api('card?id=' + encodeURIComponent(q.target));
    const albums = state.opts.albums;
    const defaultAlbum = albums.find((a) => a.name === 'TCG Collector') || albums[0];
    body =
      '<section class="panel">' +
      section(t('Cíl v katalogu', 'Catalogue target')) +
      '<div class="row" style="border:0"><span class="row-thumb" style="width:56px">' +
      photo(card) +
      '</span><span class="row-main"><span class="row-title">' +
      e(card.name) +
      '</span><span class="row-sub">' +
      e(card.set_name + ' · ' + card.number) +
      '</span></span>' +
      anchor('unidentified', { ...context, q: inputName, series: q.series, set: q.set, results: q.results }, t('Změnit', 'Change'), 'btn btn-sm btn-ghost') +
      '</div>';
    if (card.printings.length && defaultAlbum)
      body +=
        '<form data-form="identify-save" class="form-grid" data-key="' +
        crypto.randomUUID() +
        '" data-remaining="' +
        row.remaining +
        '"><div class="choice-group">' +
        card.printings
          .map((p, i) => '<label class="choice"><input type="radio" name="printing" required value="' + e(p.id) + '"' + (card.printings.length === 1 && !i ? ' checked' : '') + '><span>' + e(printLabel(p)) + '</span></label>')
          .join('') +
        '</div><div class="split" style="gap:12px">' +
        field(t('Album', 'Binder'), select('album', albums.map((a) => [a.id, a.name]), defaultAlbum.id)) +
        field(t('Počet kusů', 'Copies'), '<input class="input" name="qty" type="number" inputmode="numeric" required min="1" max="' + row.remaining + '" value="' + row.remaining + '">') +
        '</div><p class="form-error" role="alert"></p><button class="btn btn-primary btn-lg btn-block">' +
        label('check', t('Potvrdit přiřazení', 'Confirm assignment')) +
        '</button></form>';
    else body += '<p class="fineprint">' + t('Karta zatím nemá doložený tisk.', 'This card has no documented printing yet.') + '</p>';
    body += '</section>';
  } else {
    const list = await api('cards?' + new URLSearchParams({ q: inputName, set: q.set || '', series: q.series || '', page: q.results || 1, limit: 12 }));
    body =
      '<section class="panel">' +
      section(t('Najít kartu v katalogu', 'Find the catalogue card')) +
      '<form data-form="identify-search" class="form-grid">' +
      '<div class="toolbar">' + searchBox(inputName, t('Název nebo číslo', 'Name or number')) + '<button class="btn btn-secondary" aria-label="' + t('Hledat', 'Search') + '">' + icon('search', 18) + '</button></div>' +
      '<div class="split" style="gap:8px">' +
      select('series', [...new Set(state.opts.sets.map((s) => s.series))].map((v) => [v, v]), q.series, t('Všechny série', 'All series')) +
      select('set', state.opts.sets.map((s) => [s.id, s.name + ' · ' + s.code]), q.set, t('Všechny edice', 'All sets')) +
      '</div></form><div class="list" style="margin-top:8px">' +
      (list.rows.length
        ? list.rows
            .map((c) =>
              anchor(
                'unidentified',
                { ...context, q: inputName, series: q.series, set: q.set, results: list.page, target: c.id },
                '<span class="row-thumb">' + photo(c) + '</span><span class="row-main"><span class="row-title">' + e(c.name) + '</span><span class="row-sub">' + e(c.set_name + ' · ' + c.number) + '</span></span>' + icon('right', 18),
                'row',
              ),
            )
            .join('')
        : '<p class="fineprint">' + t('Žádná shoda. Zkuste číslo nebo jiný název.', 'No match. Try a number or another name.') + '</p>') +
      '</div>' +
      pager('unidentified', { ...context, q: inputName, set: q.set }, list.page, Math.ceil(list.total / list.limit)).replaceAll('page=', 'results=') +
      '</section>';
  }
  return pageHead({ title: t('Přiřadit položku', 'Assign entry'), back }) + '<div class="split">' + sourceBox + body + '</div>';
}
