// "Sady" of an "Art I've seen" collection (server/art-sets.mjs): everything by one artist or in
// one museum against what the collector has seen, the way a Pokédex fills up. A work is ticked
// "Viděno" or kept for later as "Chci vidět"; both make an item of the collection, so the rest of
// the app (the list, the item page, albums, export) works with it as with any other item.
//
// Data and pictures are not ours: the catalogue is Wikidata's (CC0) and every picture is a link to
// Wikimedia Commons that opens the file's page with its author and licence. A photograph of a
// sculpture also names its photographer and licence right under it.
import { state, t, e, f, api, anchor, icon, pageHead, empty, toast, message, modal, close, pager, href } from './ui.js';
import { activeSpace } from './collections.js';
import { countryName } from './collections-views.js';
import { offerUndo } from './journal.js';

export const ART_SEEN = 'artseen';
const sp = () => activeSpace().id;
const refresh = () => dispatchEvent(new HashChangeEvent('hashchange'));
const ctx = { refresh: async () => refresh() };
const SEEN = () => t('Viděno', 'Seen');
const WANT = () => t('Chci vidět', 'Want to see');
/** Today as the collector's calendar has it (the server's day may already be tomorrow). */
function today() {
  const d = new Date();
  const two = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate());
}
const progress = (seen, total) =>
  '<span class="c-progress" role="img" aria-label="' + e(seen + ' / ' + total) + '"><span style="width:' + (total ? Math.round((seen / total) * 100) : 0) + '%"></span></span>';
// A picture from Commons: no referrer leaves the app, and one that does not load gives way to the mark.
const picture = (src, alt, cls = '') =>
  src
    ? '<img' + (cls ? ' class="' + cls + '"' : '') + ' src="' + e(src) + '" alt="' + e(alt) + '" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-art-pic>'
    : '<span class="a-nopic">' + icon('image', 22) + '</span>';
const sourceLine = () =>
  '<p class="muted c-source"><small>' +
  t('Údaje: ', 'Data: ') + '<a href="https://www.wikidata.org/" target="_blank" rel="noopener">Wikidata</a> (CC0). ' +
  t('Obrázky: ', 'Pictures: ') + '<a href="https://commons.wikimedia.org/" target="_blank" rel="noopener">Wikimedia Commons</a>, ' +
  e(t('autor a licence jsou u každého z nich. Rarityfolio není aplikací žádného muzea.', 'each with its author and licence. Rarityfolio is not an app of any museum.')) +
  '</small></p>';

/* ---------------- The list of sets ---------------- */
const setSub = (x) =>
  [x.kind === 'artist' ? x.life : countryName(x.country), x.seen + ' / ' + f(x.total), x.wanted ? t('chci vidět ', 'want to see ') + x.wanted : ''].filter(Boolean).join(' · ');
const setTile = (x) =>
  anchor('c-sets', { set: x.key },
    '<span class="a-set-pic">' + picture(x.image, '') + '</span>' +
    '<span class="c-set-text"><b>' + e(x.name) + '</b><small>' + e(setSub(x)) + '</small></span>' +
    progress(x.seen, x.total), 'c-set a-set' + (x.seen ? ' is-started' : ''));
function setsHtml(r) {
  const none = r.q ? t('Nic takového v katalogu není', 'Nothing like that in the catalogue') : '';
  return (
    (r.started.length ? '<h2 class="c-subhead">' + e(t('Rozdělané', 'In progress')) + '</h2><div class="c-sets a-sets">' + r.started.map(setTile).join('') + '</div>' : '') +
    (r.sets.length
      ? '<h2 class="c-subhead">' + e(r.q ? t('Nalezeno', 'Found') : r.by === 'museum' ? t('Nejznámější muzea', 'Best known museums') : t('Nejznámější autoři', 'Best known artists')) + '</h2>' +
        '<div class="c-sets a-sets">' + r.sets.map(setTile).join('') + '</div>' +
        (r.total > r.sets.length + r.started.length && !r.q
          ? '<p class="muted a-more"><small>' + e(t('Dalších {0} najdeš hledáním podle jména.', 'Find {0} more by searching by name.', [f(r.total - r.sets.length)])) + '</small></p>'
          : '')
      : none ? empty(none, '', '', 'search') : '')
  );
}
const setsUrl = (by, q) => 'v2/art/sets?sp=' + sp() + '&by=' + by + '&lang=' + state.lang + (q ? '&q=' + encodeURIComponent(q) : '');

export async function artSetsView(q) {
  if (activeSpace().preset !== ART_SEEN) return empty(t('Jen ve sbírce viděných děl', 'Only in a collection of art you have seen'), '', '', 'image');
  if (q.set) return setPage(q);
  const by = q.by === 'museum' ? 'museum' : 'artist';
  const r = await api(setsUrl(by, q.q));
  if (!r.works) return pageHead({ title: t('Sady', 'Art sets') }) + empty(t('Katalog děl tu zatím není', 'The art catalogue is not here yet'), '', '', 'image');
  const tab = (key, name, n) => anchor('c-sets', { by: key }, e(name) + ' <b>' + f(n) + '</b>', key === by ? 'is-active' : '');
  return (
    pageHead({
      title: t('Sady', 'Art sets'),
      sub: e(t('Všechno od jednoho autora nebo z jednoho muzea. Odškrtávej, co už znáš naživo.', 'Everything by one artist or in one museum. Tick what you have seen in person.')),
    }) +
    '<p class="a-count"><span class="chip ok">' + icon('check', 14) + e(SEEN() + ' ' + f(r.seen)) + '</span>' +
    (r.wanted ? anchor('c-wanted', {}, icon('heart', 14) + e(WANT() + ' ' + f(r.wanted)), 'chip') : '') + '</p>' +
    '<div class="a-bar"><nav class="segmented">' + tab('artist', t('Autoři', 'Artists'), r.artists) + tab('museum', t('Muzea', 'Museums'), r.museums) + '</nav>' +
    '<form class="searchbox a-search" data-art-find="' + by + '" role="search">' + icon('search', 18) +
    '<input class="input" type="search" name="q" enterkeyhint="search" autocomplete="off" value="' + e(q.q || '') + '" aria-label="' + e(t('Hledat sadu', 'Search sets')) +
    '" placeholder="' + e(by === 'museum' ? t('Muzeum, třeba Prado', 'A museum, say Prado') : t('Autor, třeba Vermeer', 'An artist, say Vermeer')) + '"></form></div>' +
    '<div data-art-sets>' + setsHtml(r) + '</div>' +
    sourceLine()
  );
}
// Typing filters the sets in place: the screen stays, the address keeps the word for "back".
let findTimer = 0;
let findSeq = 0;
document.addEventListener('input', (ev) => {
  const form = ev.target.closest?.('[data-art-find]');
  if (!form) return;
  clearTimeout(findTimer);
  findTimer = setTimeout(async () => {
    const by = form.dataset.artFind;
    const q = ev.target.value.trim();
    const seq = ++findSeq;
    try {
      const r = await api(setsUrl(by, q));
      const box = document.querySelector('[data-art-sets]');
      if (seq !== findSeq || !box) return;
      box.innerHTML = setsHtml(r);
      history.replaceState(history.state, '', href('c-sets', { by: by === 'museum' ? by : undefined, q: q || undefined }));
    } catch (err) {
      toast(message(err), { tone: 'error' });
    }
  }, 250);
});
document.addEventListener('submit', (ev) => ev.target.matches?.('[data-art-find]') && ev.preventDefault());

/* ---------------- One set ---------------- */
// The works on the screen, for the preview (no second question to the server).
let shown = new Map();
const markButtons = (w, big = false) => {
  const cls = big ? 'btn' : 'btn btn-sm';
  if (w.owned)
    return anchor('c-item', { id: w.item }, icon('check', 16) + '<span>' + (w.owned > 1 ? w.owned + '× ' : '') + SEEN() + '</span>', cls + ' btn-ghost is-on', big ? 'data-art-close' : '');
  return (
    '<button type="button" class="' + cls + ' btn-primary" data-art-mark="owned" data-ref="' + e(w.ref) + '">' + icon('check', 16) + '<span>' + SEEN() + '</span></button>' +
    (w.wanted
      ? '<span class="chip a-wanted" title="' + e(WANT()) + '">' + icon('heart', 14) + (big ? e(WANT()) : '') + '</span>'
      : '<button type="button" class="' + (big ? cls + ' btn-ghost' : 'icon-btn sm') + '" data-art-mark="wanted" data-ref="' + e(w.ref) + '" aria-label="' + e(WANT()) + '" title="' + e(WANT()) + '">' +
        icon('heart', 16) + (big ? '<span>' + WANT() + '</span>' : '') + '</button>')
  );
};
// A print is held by several museums at once: the one named stands for them, "+3" for the rest.
const whereText = (w) => (w.museum ? w.museum + (w.more ? ' +' + w.more : '') : w.kind === 'print' ? t('grafika', 'print') : '');
const KIND_NAMES = () => ({ painting: t('Obrazy', 'Paintings'), sculpture: t('Sochy', 'Sculptures'), print: t('Grafiky', 'Prints') });
function workTile(w, kind, i) {
  const sub = [w.year, kind === 'artist' ? whereText(w) : w.artist].filter(Boolean).join(' · ');
  return (
    '<article class="tile c-tile a-work' + (w.owned ? ' is-seen' : w.wanted ? ' is-wanted' : '') + '" style="--i:' + (i % 24) + '">' +
    '<button type="button" class="a-work-art" data-art-open="' + e(w.ref) + '" aria-label="' + e(w.title) + '">' + picture(w.image, w.title) +
    (w.owned ? '<span class="a-tick">' + icon('check', 14) + '</span>' : '') + '</button>' +
    '<span class="c-tile-body"><b>' + e(w.title) + '</b><span class="a-work-sub">' + e(sub) + '</span></span>' +
    '<span class="a-work-act">' + markButtons(w) + '</span></article>'
  );
}

// Four kinds do not fit a phone and the bar scrolls sideways: the chosen kind must not start out of sight.
// The page is put in place by the app a moment after this module hands it over, so the bar is awaited.
let bars = 0;
function showKind(bar, tries = 40) {
  requestAnimationFrame(() => {
    const nav = document.querySelector('.a-kinds[data-bar="' + bar + '"]');
    const on = nav?.querySelector('.is-active');
    if (!on) return void (tries > 0 && bar === bars && showKind(bar, tries - 1));
    const box = nav.getBoundingClientRect();
    const tab = on.getBoundingClientRect();
    nav.scrollLeft += tab.left + tab.width / 2 - (box.left + box.width / 2);
  });
}

async function setPage(q) {
  const only = q.only === 'missing';
  const r = await api(
    'v2/art/set?sp=' + sp() + '&key=' + encodeURIComponent(q.set) + '&lang=' + state.lang + (only ? '&only=missing' : '') +
      (q.kind ? '&kind=' + encodeURIComponent(q.kind) : '') + (q.page ? '&page=' + encodeURIComponent(q.page) : ''),
  );
  const s = r.set;
  shown = new Map(r.works.map((w) => [w.ref, w]));
  // Paintings, sculptures and prints apart, where the set has more than one of them.
  const names = KIND_NAMES();
  const kinds = Object.keys(names).filter((k) => s.kinds?.[k]);
  const kindTab = (k, name, n) => anchor('c-sets', { set: s.key, kind: k || undefined, only: only ? 'missing' : undefined }, e(name) + ' <b>' + f(n) + '</b>', (r.kind || '') === k ? 'is-active' : '');
  const bar = ++bars;
  const kindBar = kinds.length > 1 ? '<nav class="segmented a-kinds" data-bar="' + bar + '">' + kindTab('', t('Vše', 'All'), s.total) + kinds.map((k) => kindTab(k, names[k], s.kinds[k].total)).join('') + '</nav>' : '';
  if (kindBar && r.kind) showKind(bar);
  return (
    pageHead({
      title: s.name,
      // One short line beside the button: the bar under it and the ticks say the rest.
      sub: e([s.kind === 'artist' ? s.life : countryName(s.country), s.seen + ' / ' + f(s.total)].filter(Boolean).join(' · ')),
      back: ['c-sets', s.kind === 'museum' ? { by: 'museum' } : {}, t('Sady', 'Art sets')],
      actions: anchor('c-sets', { set: s.key, kind: r.kind || undefined, ...(only ? {} : { only: 'missing' }) }, icon(only ? 'menu' : 'missing', 18) + '<span>' + (only ? t('Ukázat vše', 'Show all') : t('Jen neviděná', 'Unseen only')) + '</span>', 'btn btn-ghost'),
    }) +
    progress(s.seen, s.total) +
    kindBar +
    (r.works.length
      ? '<div class="card-grid c-grid a-grid">' + r.works.map((w, i) => workTile(w, s.kind, i)).join('') + '</div>' +
        pager('c-sets', { set: s.key, kind: r.kind || undefined, only: only ? 'missing' : undefined }, r.page, r.pages)
      : empty(t('Všechno už jsi tu viděl', 'You have seen it all'), '', '', 'check')) +
    '<p class="muted c-source"><small>' + e(t('Obrazy a sochy, které mají muzeum, a známé grafiky. Co je zrovna vystavené, katalog neví.', 'Paintings and sculptures that have a museum, and well-known prints. The catalogue does not know what is on show right now.')) +
    ' <a href="' + e(s.url) + '" target="_blank" rel="noopener">Wikidata</a></small></p>' +
    sourceLine()
  );
}

/** A work up close: the bigger picture, what the catalogue knows and the two buttons. */
function openWork(w) {
  const row = (name, value) => (value ? '<div><dt>' + e(name) + '</dt><dd>' + value + '</dd></div>' : '');
  modal(
    '<div class="a-view">' +
      (w.picture
        ? '<a class="a-view-pic" href="' + e(w.picture_page) + '" target="_blank" rel="noopener">' + picture(w.picture, w.title) + '</a>'
        : '<p class="muted a-view-none">' + e(t('Volný obrázek tohoto díla není.', 'There is no free picture of this work.')) + '</p>') +
      '<dl class="a-facts">' +
      row(t('Autor / dílna', 'Artist / maker'), anchor('c-sets', { set: w.artist_key }, e(w.artist), '', 'data-art-close')) +
      row(t('Rok', 'Year'), w.year ? e(String(w.year)) : '') +
      row(
        t('Kde je', 'Where'),
        w.museum
          ? anchor('c-sets', { set: w.museum_key }, e(w.museum), '', 'data-art-close') + (w.country ? ' · ' + e(countryName(w.country)) : '') +
            (w.more ? ' · ' + e(t('a další ({0})', 'and others ({0})', [w.more])) : '')
          : '',
      ) +
      row(t('Součást', 'Part of'), w.series ? e(w.series) : '') +
      row(t('Inventární číslo', 'Inventory number'), w.inventory ? e(w.inventory) : '') +
      '</dl><p class="muted a-view-src"><small>' + t('Údaje: ', 'Data: ') + '<a href="' + e(w.url) + '" target="_blank" rel="noopener">Wikidata</a>' +
      (w.picture
        ? ' · ' + t('Obrázek: ', 'Picture: ') + '<a href="' + e(w.picture_page) + '" target="_blank" rel="noopener">Wikimedia Commons</a>' +
          // A photograph of a sculpture is its photographer's: the name and the licence stand by it.
          (w.picture_credit ? ' · ' + e(t('Foto: {0}', 'Photo: {0}', [w.picture_credit])) : '')
        : '') + '</small></p>' +
      '<div class="sheet-foot a-view-act">' + markButtons(w, true) + '</div></div>',
    { title: w.title },
  );
}

document.addEventListener('click', async (ev) => {
  const open = ev.target.closest('[data-art-open]');
  if (open) {
    const w = shown.get(open.dataset.artOpen);
    return void (w && openWork(w));
  }
  if (ev.target.closest('[data-art-close]')) close();
  const b = ev.target.closest('[data-art-mark]');
  if (!b || b.disabled) return;
  ev.preventDefault();
  b.disabled = true;
  const state_ = b.dataset.artMark;
  try {
    const it = await api('v2/art/mark', { space: sp(), ref: b.dataset.ref, state: state_, date: today(), lang: state.lang });
    if (it.title) offerUndo((state_ === 'wanted' ? WANT() : SEEN()) + ': ' + it.title, ctx);
    close();
    refresh();
  } catch (err) {
    toast(message(err), { tone: 'error' });
    b.disabled = false;
  }
});
// A picture Commons does not give (a renamed file, a busy server): the mark of the collection
// instead. On window, so it comes before the app's own placeholder for a broken picture.
window.addEventListener('error', (ev) => {
  const img = ev.target;
  if (!img?.matches?.('[data-art-pic]')) return;
  ev.stopImmediatePropagation();
  const none = document.createElement('span');
  none.className = 'a-nopic';
  none.innerHTML = icon('image', 22);
  img.replaceWith(none);
}, true);
