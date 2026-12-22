// Public shareable Lot view (#lot?slug=...) opened via /lot/<slug> without requiring sign-in.
import { publicUrl,
  t,
  e,
  f,
  icon,
  api,
  anchor,
  money,
  date,
  photo,
  empty,
  liquidityChip,
  toast,
} from './ui.js';
// Report / block (App Store 1.2); v2.js loads v2-safety.js on this screen so its actions are wired.
import { safetyMenu } from './v2-safety.js';
import { writeButton } from './messages.js';

const fmtCzk = (v) => v == null ? '—' : money(v, 'CZK', 10000);

export async function lotView(q) {
  if (!q?.slug) {
    return empty(t('Chybí odkaz nabídky', 'Missing listing link'), '', anchor('scanner', { mode: 'lot' }, t('Otevřít Hromadu', 'Open Lot scanner'), 'btn btn-primary'), 'scan');
  }
  let lot;
  try {
    lot = await api('lot?slug=' + encodeURIComponent(q.slug));
  } catch (err) {
    if (err.status !== 404) throw err;
    return empty(
      t('Tato nabídka už neexistuje', 'This listing no longer exists'),
      t('Možná už byla prodána nebo ji autor smazal.', 'It may have been sold or removed by its owner.'),
      anchor('scanner', { mode: 'lot' }, t('Naskenovat vlastní karty', 'Scan your own cards'), 'btn btn-primary'),
      'scan',
    );
  }

  const diff = lot.marketTotal > 0 && lot.askingCzk != null ? Math.round(((lot.askingCzk - lot.marketTotal) / lot.marketTotal) * 100) : null;
  const count = lot.items.reduce((s, x) => s + (x.qty || 1), 0);
  const modeLabel = lot.mode === 'buyback' ? t('Výkupní nabídka', 'Buyback offer') : t('Nabídka k prodeji', 'Cards for sale');

  const pins = lot.photoUrl
    ? lot.items
        .map((it, idx) =>
          it.x != null && it.y != null
            ? '<a class="lot-pin" style="left:' +
              (it.x * 100).toFixed(2) +
              '%;top:' +
              (it.y * 100).toFixed(2) +
              '%" href="#card?id=' +
              encodeURIComponent(it.card_id) +
              '" title="' +
              e(`#${idx + 1} ${it.name} · ${fmtCzk(it.unit_czk ?? it.live_czk)}`) +
              '"><b>#' +
              (idx + 1) +
              '</b><span>' +
              e(it.name) +
              ' · ' +
              e(fmtCzk(it.unit_czk ?? it.live_czk)) +
              '</span></a>'
            : '',
        )
        .join('')
    : '';

  const rows = lot.items
    .map(
      (it, idx) =>
        anchor(
          'card',
          { id: it.card_id },
          '<span class="lot-num">#' +
            (idx + 1) +
            '</span><span class="row-thumb">' +
            photo(it) +
            '</span><span class="row-main"><span class="row-title">' +
            e(it.name) +
            (it.qty > 1 ? ' <small class="muted">×' + f(it.qty) + '</small>' : '') +
            '</span><span class="row-sub">' +
            e([it.code, it.number && '#' + it.number, it.set_name, it.printing_id ? it.variant : t('Ověřit tisk', 'Verify printing'), it.condition].filter(Boolean).join(' · ')) +
            '</span><span class="chip-row" style="margin-top:4px">' +
            liquidityChip(it.liquidity) +
            '</span></span><span class="row-end"><b class="num">' +
            e(fmtCzk(it.unit_czk ?? it.live_czk)) +
            '</b>' +
            (it.live_czk != null ? '<small class="muted">' + t('trh ', 'mkt ') + e(fmtCzk(it.live_czk)) + '</small>' : '') +
            '</span>',
          'row',
        ),
    )
    .join('');

  return (
    '<div class="lot-public stack" data-lot-slug="' +
    e(lot.slug) +
    '">' +
    '<section class="lot-public-hero night on-dark">' +
    '<div class="lot-public-top">' +
    '<div><span class="eyebrow" style="color:#d8c4ff">' +
    e(modeLabel) +
    (lot.seller ? ' · @' + e(lot.seller) : '') +
    '</span><h1>' +
    e(lot.title) +
    '</h1><p class="lot-public-sub">' +
    f(count) +
    ' ' +
    t('ověřených karet', 'verified cards') +
    ' · ' +
    e(date(String(lot.created || '').slice(0, 10))) +
    ' · ' +
    f(lot.views) +
    ' ' +
    t('zobrazení', 'views') +
    '</p></div>' +
    '<div class="lot-public-price"><b>' +
    e(lot.asking == null ? '—' : money(lot.asking, lot.currency)) +
    '</b><small>' +
    t('Tržní hodnota ≈ ', 'Live market ≈ ') +
    e(fmtCzk(lot.marketTotal)) +
    (diff != null ? ' (' + (diff > 0 ? '+' : '') + diff + ' %)' : '') +
    '</small></div></div>' +
    (lot.note ? '<p class="lot-public-note">' + e(lot.note) + '</p>' : '') +
    '<div class="chip-row" style="margin-top:12px">' +
    '<button type="button" class="btn btn-glass btn-sm" data-lot-pub="copy">' +
    icon('check', 15) +
    '<span>' +
    t('Kopírovat odkaz', 'Copy link') +
    '</span></button>' +
    (lot.seller ? anchor('collector', { handle: lot.seller }, icon('user', 15) + '<span>@' + e(lot.seller) + '</span>', 'btn btn-glass btn-sm') : '') +
    (lot.mine ? '' : writeButton(lot.seller, lot.title, 'btn btn-glass btn-sm')) +
    anchor('scanner', { mode: 'lot' }, icon('scan', 15) + '<span>' + t('Vytvořit vlastní nabídku', 'Create your own listing') + '</span>', 'btn btn-glass btn-sm') +
    (lot.mine ? '' : safetyMenu({ handle: lot.seller, kind: 'lot', ref: lot.slug, cls: 'btn btn-glass btn-sm' })) +
    '</div></section>' +
    (lot.mine && !lot.seller
      ? '<div class="notice">' + icon('eyeoff', 18) + '<span>' + e(t('Tvůj profil je soukromý, takže ti zájemci nemůžou napsat.', 'Your profile is private, so interested collectors cannot write to you.')) + '</span>' + anchor('profile', {}, t('Zveřejnit', 'Make public'), 'btn btn-sm btn-primary') + '</div>'
      : '') +
    (lot.photoUrl
      ? '<section class="panel" style="padding:10px"><div class="lot-photo-stage"><img src="' +
        e(lot.photoUrl) +
        '" alt="' +
        e(lot.title) +
        '">' +
        pins +
        '</div></section>'
      : '') +
    '<section class="panel"><div class="panel-head"><h2>' +
    t('Seznam karet a aktuální ceny', 'Cards & live verified prices') +
    '</h2><span class="chip">' +
    f(count) +
    ' ' +
    t('ks', 'pcs') +
    '</span></div><div class="list">' +
    rows +
    '</div></section></div>'
  );
}

export function mountLotView(main) {
  const root = main.querySelector('.lot-public');
  if (!root) return;
  root.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-lot-pub="copy"]');
    if (!btn) return;
    const url = publicUrl('/lot/' + root.dataset.lotSlug);
    try { await navigator.clipboard.writeText(url); toast(t('Odkaz zkopírován', 'Link copied')); }
    catch { toast(url); }
  });
}
