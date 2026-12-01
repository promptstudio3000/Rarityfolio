// Výloha (server/showcase.mjs): an own collection shared by a secret link. /s/<token> opens
// #showcase?t=<token> (app.js); &item=<id> shows one item. Anyone with the link can look; the
// owner's name is not shown. The owner sets it up in the collection's settings
// (showcaseSettings below, rendered by collections-views.js settingsView).
import { publicUrl, state, t, e, f, api, href, anchor, action, icon, pageHead, empty, money, pager, toggle, toast } from './ui.js';
import { localizeFields, tplValue, countryName } from './collections-views.js';

const tok = (q) => encodeURIComponent(q.t || '');
const photoUrl = (q, id, small = true) => '/api/v2/showcase/photo?t=' + tok(q) + '&id=' + id + (small ? '&thumb=1' : '');
const years = (it) => (it.year_from == null ? '' : it.year_to != null && it.year_to !== it.year_from ? it.year_from + '–' + it.year_to : String(it.year_from));
const face = (it) => (it.face_value == null ? '' : f(it.face_value) + (it.face_unit ? ' ' + it.face_unit : ''));
const meta = (it) => [years(it), countryName(it.country), it.condition].filter(Boolean).join(' · ');
const est = (it) => (it.est_amount != null ? money(it.est_amount * (it.qty || 1), it.est_currency) : '');
const mark = (c, size = 44) => '<span class="space-mark" data-palette="' + e(c.palette) + '" style="--mark:' + size + 'px">' + icon(c.mark || 'box', Math.round(size * 0.55)) + '</span>';
/** "1 předmět · 2 předměty · 5 předmětů" with the collection's own noun when it has one. */
function count(c, n) {
  const words = state.lang === 'cs' && c.noun?.cs ? c.noun.cs : null;
  if (words) return f(n) + ' ' + (n === 1 ? words[0] : n >= 2 && n <= 4 ? words[1] : words[2]);
  return f(n) + ' ' + (n === 1 ? t('předmět', 'item') : t('předmětů', 'items'));
}
const report = (q) =>
  state.user?.member
    ? action('safety-report-open', icon('info', 16) + '<span>' + t('Nahlásit výlohu', 'Report showcase') + '</span>', 'btn btn-sm btn-ghost', 'data-kind="showcase" data-ref="' + e(q.t) + '"')
    : '';
const gone = () =>
  empty(
    t('Výloha není dostupná', 'This showcase is not available'),
    t('Majitel ji možná zrušil nebo poslal nový odkaz.', 'The owner may have removed it or shared a new link.'),
    anchor('dashboard', {}, t('Otevřít Rarityfolio', 'Open Rarityfolio'), 'btn btn-primary'),
    'eyeoff',
  );

/** #showcase?t=&q=&page=&item= */
export async function showcaseView(q) {
  if (q.item) return itemView(q);
  let d;
  try {
    d = await api('v2/showcase?' + new URLSearchParams({ t: q.t || '', ...(q.q ? { q: q.q } : {}), ...(q.page ? { page: q.page } : {}) }));
  } catch (error) {
    if (error.status !== 404) throw error;
    return gone();
  }
  const c = d.collection;
  const tile = (it, i) =>
    '<article class="tile c-tile" style="--i:' + (i % 24) + '">' +
    anchor('showcase', { t: q.t, item: it.id },
      '<span class="c-tile-art">' +
        (it.photo
          ? '<span class="c-thumb c-thumb-tile has-photo"><img src="' + photoUrl(q, it.photo) + '" alt="' + e(it.title) + '" loading="lazy" decoding="async"></span>'
          : '<span class="c-thumb c-thumb-tile">' + (face(it) ? '<span class="c-coin-face"><span><b>' + e(face(it)) + '</b></span></span>' : icon(c.mark || 'box', 34)) + '</span>') +
        (it.qty > 1 ? '<span class="tile-qty">' + f(it.qty) + '×</span>' : '') +
      '</span><span class="c-tile-body"><b>' + e(it.title) + '</b><span class="tile-line">' +
      (d.show_value ? '<span class="tile-price' + (est(it) ? '' : ' is-none') + '">' + e(est(it) || '—') + '</span>' : '') +
      '<span class="tile-num">' + e(meta(it)) + '</span></span></span>', 'tile-link') +
    '</article>';
  return (
    '<header class="showcase-head">' + mark(c, 56) + '<div><p class="showcase-kicker">' + icon('eye', 14) + ' ' + t('Výloha sbírky', 'Collection showcase') + '</p>' +
    '<h1>' + e(c.name) + '</h1><p class="muted">' + e(count(c, d.count)) + (d.pieces > d.count ? ' · ' + f(d.pieces) + ' ' + t('ks', 'pcs') : '') + '</p></div></header>' +
    (d.mine ? '<p class="showcase-own fineprint">' + icon('info', 14) + ' ' + t('Takhle výlohu vidí ostatní. Nastavíš ji v nastavení sbírky.', 'This is how others see your showcase. Change it in the collection settings.') + '</p>' : '') +
    (d.mine ? '' : '<div class="form-actions showcase-contact">' + anchor('message-new', { t: q.t }, icon('chat', 18) + '<span>' + t('Napsat majiteli', 'Write to the owner') + '</span>', 'btn btn-primary') + '</div>') +
    (d.intro ? '<p class="showcase-intro">' + e(d.intro).replace(/\n/g, '<br>') + '</p>' : '') +
    (d.count > 12 || q.q
      ? '<form class="forum-bar" data-form="showcase-search"><input type="hidden" name="t" value="' + e(q.t) + '"><input class="input" type="search" name="q" value="' + e(q.q || '') + '" placeholder="' + e(t('Hledat ve výloze', 'Search the showcase')) + '" aria-label="' + e(t('Hledat ve výloze', 'Search the showcase')) + '">' +
        '<button class="btn btn-ghost" type="submit">' + icon('search', 18) + '<span>' + t('Hledat', 'Search') + '</span></button></form>'
      : '') +
    (d.items.length
      ? '<div class="card-grid c-grid">' + d.items.map(tile).join('') + '</div>'
      : empty(q.q ? t('Nic neodpovídá hledání', 'Nothing matches the search') : t('Výloha je zatím prázdná', 'The showcase is empty for now'), '', '', 'search')) +
    pager('showcase', q, d.page, d.pages) +
    '<footer class="showcase-foot fineprint">' + t('Sdíleno přes Rarityfolio. Majitel vybral, co se tu ukazuje.', 'Shared with Rarityfolio. The owner chose what is shown here.') + ' ' + report(q) + '</footer>'
  );
}

async function itemView(q) {
  let it;
  try {
    it = await api('v2/showcase/item?t=' + tok(q) + '&id=' + encodeURIComponent(q.item));
  } catch (error) {
    if (error.status !== 404) throw error;
    return gone();
  }
  const d = it.showcase;
  const fields = localizeFields(d.fields);
  const rows = [
    [t('Rok', 'Year'), e(years(it))],
    [t('Země', 'Country'), e(countryName(it.country))],
    [t('Stav', 'Condition'), e(it.condition || '')],
    [t('Nominál', 'Face value'), e(face(it))],
    [t('Počet', 'Quantity'), it.qty > 1 ? e(f(it.qty)) : ''],
    [t('Odhad', 'Estimate'), d.show_value ? e(est(it)) : ''],
    ...fields.map((x) => [x.label, it.fields[x.key] == null ? '' : tplValue(x, it.fields[x.key])]),
  ].filter(([, v]) => v);
  return (
    pageHead({ title: it.title, sub: e(meta(it)), back: ['showcase', { t: q.t }, d.collection.name] }) +
    '<div class="c-detail">' +
    (it.photos.length
      ? '<div class="c-detail-art"><div class="c-gallery">' +
        it.photos.map((p, i) => '<figure class="c-shot' + (i ? '' : ' is-cover') + '"><a href="' + photoUrl(q, p.id, false) + '" target="_blank" rel="noopener"><img src="' + photoUrl(q, p.id) + '" alt="" loading="lazy"></a></figure>').join('') +
        '</div></div>'
      : '') +
    '<div class="c-detail-body">' +
    (rows.length ? '<section class="c-dl"><dl>' + rows.map(([k, v]) => '<div class="c-dl-row"><dt>' + e(k) + '</dt><dd>' + v + '</dd></div>').join('') + '</dl></section>' : '') +
    '</div></div>'
  );
}

export const showcaseForms = {
  'showcase-search': (b) => {
    location.hash = href('showcase', { t: b.t, ...(b.q ? { q: b.q } : {}) });
  },
};

/* ---------------- Owner's settings (in the collection settings, collections-views.js) ---------------- */
/** The "Výloha" panel of an own collection's settings. */
export function showcaseSettings(s, sc) {
  const link = sc.path ? publicUrl(sc.path) : '';
  const fields = localizeFields(sc.offered);
  return (
    '<section class="panel" id="c-showcase"><div class="panel-head"><h2>' + t('Výloha', 'Showcase') + '</h2>' +
    (sc.on ? '<span class="chip">' + icon('eye', 14) + ' ' + f(sc.views) + ' ' + t('zobrazení', 'views') + '</span>' : '') + '</div>' +
    '<p class="fineprint">' + e(t('Ukaž sbírku komukoli přes tajný odkaz. Uvidí jen předměty, které vlastníš, a jen to, co tu vybereš. Cenu pořízení, odkud kus je, umístění, poznámky, soukromá pole ani doklady nikdy neukážeme. Odkaz můžeš kdykoli zrušit.', 'Show the collection to anyone through a secret link. They see only the items you own and only what you pick here. The purchase price, where an item came from, its location, notes, private fields and documents are never shown. You can revoke the link at any time.')) + '</p>' +
    (sc.on
      ? '<div class="showcase-link"><input class="input" readonly value="' + e(link) + '" aria-label="' + e(t('Odkaz na výlohu', 'Showcase link')) + '">' +
        '<button type="button" class="btn btn-primary" data-c-action="showcase-copy" data-link="' + e(link) + '">' + icon('upload', 18) + '<span>' + t('Sdílet odkaz', 'Share link') + '</span></button>' +
        anchor('showcase', { t: sc.token }, icon('eye', 18) + '<span>' + t('Náhled', 'Preview') + '</span>', 'btn btn-ghost') + '</div>'
      : '') +
    '<form class="form-grid" data-form="c-showcase"><input type="hidden" name="sp" value="' + s.id + '">' +
    // K06: picked items by default; the owner may show the whole collection instead.
    '<fieldset class="field"><legend class="field-label">' + t('Co výloha ukazuje', 'What the showcase shows') + '</legend><div class="choice-group">' +
    [['picked', t('Vybrané předměty', 'Picked items')], ['all', t('Celou sbírku', 'Whole collection')]]
      .map(([v, text]) => '<label class="choice"><input type="radio" name="scope" value="' + v + '"' + (sc.scope === v ? ' checked' : '') + '><span>' + e(text) + '</span></label>')
      .join('') +
    '</div><small class="field-hint">' +
    e(sc.scope === 'all'
      ? t('Ukáže všechno, co vlastníš, i předměty přidané později.', 'Shows everything you own, including items you add later.')
      : t('Ukáže jen předměty, které přidáš do výlohy v jejich detailu. Vybráno: {0}.', 'Shows only the items you add to the showcase on their page. Picked: {0}.', [sc.picked || 0])) +
    '</small></fieldset>' +
    '<label class="field"><span class="field-label">' + t('Úvodní text (nepovinné)', 'Intro (optional)') + '</span><textarea class="input" name="intro" rows="2" maxlength="500">' + e(sc.intro) + '</textarea></label>' +
    toggle('show_photos', t('Ukázat fotky', 'Show photos'), sc.show_photos, t('Doklady (účtenky, certifikáty) zůstanou skryté.', 'Documents (receipts, certificates) stay hidden.')) +
    toggle('show_value', t('Ukázat odhad hodnoty', 'Show estimated value'), sc.show_value) +
    (fields.length
      ? '<fieldset class="field"><legend class="field-label">' + t('Pole šablony ve výloze', 'Template fields in the showcase') + '</legend>' +
        fields.map((x) => '<label class="c-check"><input type="checkbox" name="fields" value="' + e(x.key) + '"' + (sc.fields.includes(x.key) ? ' checked' : '') + '> ' + e(x.label) + '</label>').join('') +
        '</fieldset>'
      : '') +
    '<p class="form-error" role="alert"></p><div class="form-actions"><button class="btn btn-primary" type="submit">' + icon('check', 18) + '<span>' + (sc.on ? t('Uložit výlohu', 'Save showcase') : t('Vytvořit odkaz', 'Create link')) + '</span></button>' +
    (sc.on ? '<button type="button" class="btn btn-ghost c-danger" data-c-action="showcase-revoke">' + icon('x', 18) + '<span>' + t('Zrušit odkaz', 'Revoke link') + '</span></button>' : '') +
    '</div></form></section>'
  );
}

/** Copies or shares the link (the phone's share sheet where there is one). */
export async function shareLink(link, name) {
  try {
    if (navigator.share) return void (await navigator.share({ title: name, url: link }));
  } catch (err) {
    if (err?.name === 'AbortError') return;
  }
  try {
    await navigator.clipboard.writeText(link);
    toast(t('Odkaz zkopírován', 'Link copied'));
  } catch {
    toast(link);
  }
}
