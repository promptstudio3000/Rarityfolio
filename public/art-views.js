// "Sady" of an "Art I've seen" collection (server/art-sets.mjs): everything by one artist or in
// one museum against what the collector has seen, the way a Pokédex fills up. A work is ticked
// "Viděno" or kept for later as "Chci vidět"; both make an item of the collection, so the rest of
// the app (the list, the item page, albums, export) works with it as with any other item.
//
// Data and pictures are not ours: the catalogue is Wikidata's (CC0) and every picture is a link to
// Wikimedia Commons that opens the file's page with its author and licence. A photograph of a
// sculpture also names its photographer and licence right under it.
//
// At a museum ("V muzeu"): the museums around are found on the device (art-near.js) in a list
// everybody gets alike, so neither the position nor the museums near it are ever sent anywhere. In a set several works are tapped and ticked at once, which is
// one change and one "Vrátit"; a set is searched by what a wall label says.
import { state, t, e, f, api, anchor, icon, pageHead, empty, toast, message, modal, close, pager, href } from './ui.js';
import { activeSpace } from './collections.js';
import { countryName } from './collections-views.js';
import { offerUndo } from './journal.js';
import { museumsAround, distanceText } from './art-near.js';

export const ART_SEEN = 'artseen';
const sp = () => activeSpace().id;
const refresh = () => dispatchEvent(new HashChangeEvent('hashchange'));
const ctx = { refresh: async () => refresh() };
const SEEN = () => t('Viděno', 'Seen');
const AT_MUSEUM = () => t('V muzeu', 'At a museum');
const LABEL = () => t('Vyfotit popisku', 'Photograph the label');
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
    (r.wanted ? anchor('c-wanted', {}, icon('heart', 14) + e(WANT() + ' ' + f(r.wanted)), 'chip') : '') +
    '<button type="button" class="chip a-near" data-art-near>' + icon('map', 14) + e(AT_MUSEUM()) + '</button></p>' +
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

/* ---------------- At a museum: the sets of the museums around ---------------- */
// Where every museum of the catalogue stands and what it is called, asked for once in each
// language: the same list for everybody.
let places = null;
const position = () =>
  new Promise((ok, no) =>
    navigator.geolocation ? navigator.geolocation.getCurrentPosition(ok, no, { enableHighAccuracy: true, timeout: 12000, maximumAge: 120000 }) : no({ code: 2 }),
  );
const byName = () => '<div class="sheet-foot">' + anchor('c-sets', { by: 'museum' }, icon('search', 16) + '<span>' + e(t('Najít muzeum podle jména', 'Find a museum by name')) + '</span>', 'btn btn-ghost', 'data-art-close') + '</div>';
// The museum one stands in opens ready for ticking; one further away is only looked at.
const nearRow = (x, metres, here) =>
  anchor('c-sets', { set: x.key, pick: here ? 1 : undefined },
    '<span class="f-row-text"><b>' + e(x.name) + '</b><small>' + e(distanceText(metres, f) + ' · ' + x.seen + ' / ' + f(x.total)) + '</small></span>' + icon('right', 16),
    'f-row a-near-row', 'data-art-close');
async function nearMe() {
  let spot;
  try {
    spot = (await position()).coords;
  } catch {
    // Refused, switched off or not found in time: the museum is one search away.
    return modal('<p class="muted">' + e(t('Polohu se nepodařilo zjistit. Povol ji v nastavení, nebo najdi muzeum podle jména.', 'Your position could not be found. Allow it in the settings, or find the museum by name.')) + '</p>' + byName(), { title: AT_MUSEUM() });
  }
  // Nothing asked of the server depends on where the visitor is: the list of all places, and how
  // much of every museum this collection has begun. Which museums are near is worked out here
  // and stays here; the server learns of a museum only when the visitor opens its set.
  const [all, begun] = await Promise.all([
    places?.lang === state.lang ? places : api('v2/art/places?lang=' + state.lang).then((r) => (places = { lang: state.lang, rows: r.places })),
    api('v2/art/sets/started?sp=' + sp()),
  ]);
  const around = museumsAround(all.rows, spot.latitude, spot.longitude);
  const known = new Map(all.rows.map((p) => [p[0], p]));
  const list = (title, part, here) =>
    part.length
      ? '<h3 class="c-subhead">' + e(title) + '</h3><div class="f-list">' +
        part.map(([q, metres]) => nearRow({ key: 'm:' + q, name: known.get(q)[4], total: known.get(q)[3], seen: begun.museums['m:' + q]?.[0] || 0 }, metres, here)).join('') +
        '</div>'
      : '';
  modal(
    '<div class="a-near-sheet">' +
      (around.here.length || around.near.length
        ? list(t('Tady', 'Here'), around.here, true) + list(t('V okolí', 'Nearby'), around.near, false)
        : '<p class="muted">' + e(t('Do 30 km odsud katalog žádné muzeum nemá.', 'The catalogue has no museum within 30 km of here.')) + '</p>') +
      '<p class="muted a-near-note"><small>' + e(t('Poloha zůstává v tomto zařízení.', 'Your position stays on this device.')) + '</small></p>' +
      byName() + '</div>',
    { title: AT_MUSEUM() },
  );
}

/* ---------------- One set ---------------- */
// The works on the screen, for the preview (no second question to the server).
let shown = new Map();
// The set on the screen and how it is narrowed, for its search box and its links.
let at = null;
const setQuery = (a, more = {}) => ({ set: a.set, kind: a.kind || undefined, only: a.only ? 'missing' : undefined, pick: a.pick ? 1 : undefined, also: a.also || undefined, q: a.q || undefined, ...more });
const setUrl = (a, page) =>
  'v2/art/set?sp=' + sp() + '&key=' + encodeURIComponent(a.set) + '&lang=' + state.lang + (a.only ? '&only=missing' : '') + (a.kind ? '&kind=' + encodeURIComponent(a.kind) : '') +
  (a.q ? '&q=' + encodeURIComponent(a.q) : '') + (a.also ? '&also=' + encodeURIComponent(a.also) : '') + (a.pick ? '&order=visit' : '') + (page ? '&page=' + encodeURIComponent(page) : '');
// What has been tapped for "Viděno" so far, and the day it was seen: it lasts over the pages and
// the searches of one set. The server takes a hundred works in one change.
const picks = { set: '', refs: new Set(), day: '' };
const MANY = 100;
const pickLabel = () => (picks.refs.size ? SEEN() + ' (' + f(picks.refs.size) + ')' : t('Ťukni na díla', 'Tap the works'));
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
// While picking, a tap on an unseen work chooses it and the tile has no buttons of its own: more
// works fit the screen, and "Viděno" for all of them is in the bar below.
function workTile(w, kind, i, pick) {
  const sub = [w.year, kind === 'artist' ? whereText(w) : w.artist].filter(Boolean).join(' · ');
  const free = pick && !w.owned;
  const on = free && picks.refs.has(w.ref);
  return (
    '<article class="tile c-tile a-work' + (w.owned ? ' is-seen' : w.wanted ? ' is-wanted' : '') + (on ? ' is-picked' : '') + '" style="--i:' + (i % 24) + '">' +
    '<button type="button" class="a-work-art" ' + (free ? 'data-art-pick="' + e(w.ref) + '" aria-pressed="' + on + '"' : 'data-art-open="' + e(w.ref) + '"') + ' aria-label="' + e(w.title) + '">' +
    picture(w.image, w.title) +
    (w.owned ? '<span class="a-tick">' + icon('check', 14) + '</span>' : free ? '<span class="a-pick">' + icon('check', 14) + '</span>' : '') +
    (free && w.wanted ? '<span class="a-heart" title="' + e(WANT()) + '">' + icon('heart', 12) + '</span>' : '') + '</button>' +
    '<span class="c-tile-body"><b>' + e(w.title) + '</b><span class="a-work-sub">' + e(sub) + '</span></span>' +
    (pick ? '' : '<span class="a-work-act">' + markButtons(w) + '</span>') + '</article>'
  );
}
const worksHtml = (r, a) =>
  r.works.length
    ? '<div class="card-grid c-grid a-grid">' + r.works.map((w, i) => workTile(w, r.set.kind, i, a.pick)).join('') + '</div>' + pager('c-sets', setQuery(a), r.page, r.pages)
    : r.q || r.also
      ? empty(t('Nic takového v katalogu není', 'Nothing like that in the catalogue'), '', '', 'search')
      : empty(t('Všechno už jsi tu viděl', 'You have seen it all'), '', '', 'check');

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
  const a = { set: q.set, kind: q.kind || '', only: q.only === 'missing', pick: q.pick === '1', also: q.also || '', q: q.q || '' };
  const r = await api(setUrl(a, q.page));
  const s = r.set;
  a.of = s.kind;
  if (picks.set !== s.key || !a.pick) Object.assign(picks, { set: s.key, refs: new Set(), day: '' });
  at = a;
  shown = new Map(r.works.map((w) => [w.ref, w]));
  // The links of the page keep what is typed into its search box (see the box below).
  const carry = 'data-art-carry';
  // Paintings, sculptures and prints apart, where the set has more than one of them.
  const names = KIND_NAMES();
  const kinds = Object.keys(names).filter((k) => s.kinds?.[k]);
  const kindTab = (k, name, n) => anchor('c-sets', setQuery(a, { kind: k || undefined }), e(name) + ' <b>' + f(n) + '</b>', (r.kind || '') === k ? 'is-active' : '', carry);
  const bar = ++bars;
  const kindBar = kinds.length > 1 ? '<nav class="segmented a-kinds" data-bar="' + bar + '">' + kindTab('', t('Vše', 'All'), s.total) + kinds.map((k) => kindTab(k, names[k], s.kinds[k].total)).join('') + '</nav>' : '';
  if (kindBar && r.kind) showKind(bar);
  // An artist's works in one museum (from "Kde visí zbytek"): the chip takes the museum off again.
  const alsoChip = r.also ? '<p class="a-count a-also">' + anchor('c-sets', setQuery(a, { also: undefined }), icon('x', 14) + '<span>' + e(r.also.name) + '</span>', 'chip', carry) + '</p>' : '';
  // The search by what a wall label says, and "Vybrat": tap several works, tick them at once.
  const find =
    s.total > 12 || r.q
      ? '<form class="searchbox a-search" data-art-in role="search">' + icon('search', 18) +
        '<input class="input" type="search" name="q" enterkeyhint="search" autocomplete="off" value="' + e(r.q || '') + '" aria-label="' + e(t('Hledat v sadě', 'Search this set')) +
        '" placeholder="' + e(s.kind === 'museum' ? t('Název, autor, číslo', 'Title, artist, number') : t('Název nebo muzeum', 'Title or museum')) + '"></form>' +
        // A photograph of the wall label: read on the device, only its text is asked about.
        '<label class="icon-btn a-label" title="' + e(LABEL()) + '"><input type="file" accept="image/*" capture="environment" hidden data-art-label aria-label="' + e(LABEL()) + '">' + icon('camera', 18) + '</label>'
      : '';
  const picking = anchor('c-sets', setQuery(a, { pick: a.pick ? undefined : 1 }), icon('check', 16) + '<span>' + e(t('Vybrat', 'Select')) + '</span>',
    'btn btn-sm a-picking ' + (a.pick ? 'btn-primary' : 'btn-ghost'), carry + ' aria-pressed="' + a.pick + '"');
  // Where the works still to be seen hang, the museum with the most of them first.
  const rest =
    r.places.length && !r.also
      ? '<details class="a-places"><summary>' + icon('map', 16) + '<span>' + e(t('Kde visí zbytek', 'Where the rest hangs')) + '</span><b>' + f(r.places_total) + '</b></summary><div class="f-list">' +
        r.places
          .map((p) =>
            anchor('c-sets', { set: s.key, also: p.key, only: 'missing' },
              '<span class="f-row-text"><b>' + e(p.name) + '</b><small>' + e(countryName(p.country)) + '</small></span><b class="a-left">' + f(p.left) + '</b>' + icon('right', 16), 'f-row a-near-row'))
          .join('') +
        '</div>' +
        (r.places_total > r.places.length ? '<p class="muted a-more"><small>' + e(t('A dalších {0} míst.', 'And {0} more places.', [f(r.places_total - r.places.length)])) + '</small></p>' : '') +
        '</details>'
      : '';
  const day = picks.day || today();
  return (
    pageHead({
      title: s.name,
      // One short line beside the button: the bar under it and the ticks say the rest.
      sub: e([s.kind === 'artist' ? s.life : countryName(s.country), s.seen + ' / ' + f(s.total)].filter(Boolean).join(' · ')),
      back: ['c-sets', s.kind === 'museum' ? { by: 'museum' } : {}, t('Sady', 'Art sets')],
      actions: anchor('c-sets', setQuery(a, { only: a.only ? undefined : 'missing' }), icon(a.only ? 'menu' : 'missing', 18) + '<span>' + (a.only ? t('Ukázat vše', 'Show all') : t('Jen neviděná', 'Unseen only')) + '</span>', 'btn btn-ghost', carry),
    }) +
    progress(s.seen, s.total) +
    kindBar +
    alsoChip +
    '<div class="a-bar a-in">' + find + picking + '</div>' +
    rest +
    '<div data-art-works>' + worksHtml(r, a) + '</div>' +
    (a.pick
      ? '<div class="a-visit"><input class="input a-visit-day" type="date" data-art-day value="' + e(day) + '" max="' + today() + '" aria-label="' + e(t('Den návštěvy', 'Day of the visit')) + '">' +
        '<button type="button" class="btn btn-primary" data-art-seen-all' + (picks.refs.size ? '' : ' disabled') + '>' + icon('check', 18) + '<span data-art-n>' + e(pickLabel()) + '</span></button></div>'
      : '') +
    '<p class="muted c-source"><small>' + e(t('Obrazy a sochy, které mají muzeum, a známé grafiky. Co je zrovna vystavené, katalog neví.', 'Paintings and sculptures that have a museum, and well-known prints. The catalogue does not know what is on show right now.')) +
    ' <a href="' + e(s.url) + '" target="_blank" rel="noopener">Wikidata</a>' +
    (s.lat != null
      ? ' · <a href="https://www.openstreetmap.org/?mlat=' + s.lat + '&amp;mlon=' + s.lon + '#map=17/' + s.lat + '/' + s.lon + '" target="_blank" rel="noopener">' + e(t('Mapa', 'Map')) + '</a>'
      : '') +
    '</small></p>' +
    sourceLine()
  );
}
// Typing narrows the works in place; the address and the page's links keep the word.
let inTimer = 0;
let inSeq = 0;
document.addEventListener('input', (ev) => {
  if (!ev.target.closest?.('[data-art-in]') || !at) return;
  clearTimeout(inTimer);
  inTimer = setTimeout(async () => {
    const a = { ...at, q: ev.target.value.trim() };
    const seq = ++inSeq;
    try {
      const r = await api(setUrl(a));
      const box = document.querySelector('[data-art-works]');
      if (seq !== inSeq || !box || at.set !== a.set) return;
      at = a;
      shown = new Map(r.works.map((w) => [w.ref, w]));
      box.innerHTML = worksHtml(r, a);
      history.replaceState(history.state, '', href('c-sets', setQuery(a)));
      for (const link of document.querySelectorAll('a[data-art-carry]')) {
        const [name, query = ''] = link.getAttribute('href').split('?');
        const params = new URLSearchParams(query);
        if (a.q) params.set('q', a.q);
        else params.delete('q');
        link.setAttribute('href', name + '?' + params);
      }
    } catch (err) {
      toast(message(err), { tone: 'error' });
    }
  }, 250);
});
document.addEventListener('submit', (ev) => ev.target.matches?.('[data-art-in]') && ev.preventDefault());
document.addEventListener('change', (ev) => ev.target.matches?.('[data-art-day]') && (picks.day = ev.target.value));
// The wall label: the photograph is read here (label-scan.js, as "Přečíst štítek" does), the
// server gets its text and answers with the works of the set it names. They take the place of
// the list until "Ukázat vše".
document.addEventListener('change', async (ev) => {
  const input = ev.target.closest?.('[data-art-label]');
  const file = input?.files?.[0];
  if (!file || !at) return;
  input.value = '';
  const a = at;
  const button = input.closest('label');
  button.classList.add('is-busy');
  // Reading takes a second on a new phone and over ten on an old one: the line stays above the
  // works until it is done, so the wait never looks like nothing happened.
  const reading = document.createElement('p');
  reading.className = 'a-reading';
  reading.setAttribute('role', 'status');
  reading.innerHTML = '<span class="a-reading-dot"></span>' + e(t('Čtu popisku…', 'Reading the label…'));
  document.querySelector('[data-art-works]')?.before(reading);
  try {
    const { readLabel } = await import('./label-scan.js');
    const text = (await readLabel(file)).trim();
    const r = text ? await api('v2/art/label', { space: sp(), key: a.set, text, lang: state.lang }) : { works: [] };
    const box = document.querySelector('[data-art-works]');
    if (at !== a || !box) return;
    if (!r.works.length) return void toast(t('Na popisce jsem nic z této sady nenašel', 'Nothing of this set found on the label'));
    for (const w of r.works) shown.set(w.ref, w);
    box.innerHTML =
      '<p class="a-count"><span class="chip">' + icon('camera', 14) + e(t('Z popisky', 'From the label')) + '</span>' +
      '<button type="button" class="chip a-near" data-art-all>' + icon('x', 14) + e(t('Ukázat vše', 'Show all')) + '</button></p>' +
      '<div class="card-grid c-grid a-grid">' + r.works.map((w, i) => workTile(w, a.of, i, a.pick)).join('') + '</div>';
    toast(t('Na popisce: {0}', 'On the label: {0}', [r.works[0].title]));
  } catch (err) {
    toast(message(err), { tone: 'error' });
  } finally {
    button.classList.remove('is-busy');
    reading.remove();
  }
});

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
  if (ev.target.closest('[data-art-all]')) return void refresh();
  const near = ev.target.closest('[data-art-near]');
  if (near && !near.disabled) {
    near.disabled = true;
    try {
      await nearMe();
    } catch (err) {
      toast(message(err), { tone: 'error' });
    }
    return void (near.disabled = false);
  }
  const pick = ev.target.closest('[data-art-pick]');
  if (pick) {
    const ref = pick.dataset.artPick;
    if (!picks.refs.delete(ref)) {
      if (picks.refs.size >= MANY) return void toast(t('Najednou nejvýš {0} děl', 'At most {0} works at once', [MANY]));
      picks.refs.add(ref);
    }
    const on = picks.refs.has(ref);
    pick.setAttribute('aria-pressed', on);
    pick.closest('.a-work').classList.toggle('is-picked', on);
    const n = document.querySelector('[data-art-n]');
    if (n) {
      n.textContent = pickLabel();
      n.closest('button').disabled = !picks.refs.size;
    }
    return;
  }
  const all = ev.target.closest('[data-art-seen-all]');
  if (all && !all.disabled && picks.refs.size) {
    all.disabled = true;
    try {
      const r = await api('v2/art/mark-many', { space: sp(), refs: [...picks.refs], date: document.querySelector('[data-art-day]')?.value || today(), lang: state.lang });
      picks.refs.clear();
      offerUndo(SEEN() + ' (' + f(r.marked) + ')', ctx);
      refresh();
    } catch (err) {
      toast(message(err), { tone: 'error' });
      all.disabled = false;
    }
    return;
  }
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
