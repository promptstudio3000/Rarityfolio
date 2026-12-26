// "Sady" of a "Films I've seen" collection (server/film-sets.mjs): everything by one director, a
// whole film series or the winners of an award against what the collector has seen. A film is
// ticked "Viděno" or kept for later as "Chci vidět"; both make an item of the collection, so the
// rest of the app (the list, the item page, albums, export) works with it as with any other item.
//
// The catalogue is Wikidata's (CC0). It has no pictures: a film is a line with its year, not a
// poster, so a long filmography fits one screen.
import { state, t, e, f, api, anchor, icon, pageHead, empty, toast, message, modal, close, pager, href } from './ui.js';
import { activeSpace } from './collections.js';
import { offerUndo } from './journal.js';

export const FILM_SEEN = 'filmseen';
const sp = () => activeSpace().id;
const refresh = () => dispatchEvent(new HashChangeEvent('hashchange'));
const ctx = { refresh: async () => refresh() };
const SEEN = () => t('Viděno', 'Seen');
const WANT = () => t('Chci vidět', 'Want to see');
const SETS = () => t('Sady', 'Film sets');
/** Today as the collector's calendar has it (the server's day may already be tomorrow). */
function today() {
  const d = new Date();
  const two = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate());
}
const progress = (seen, total) =>
  '<span class="c-progress" role="img" aria-label="' + e(seen + ' / ' + total) + '"><span style="width:' + (total ? Math.round((seen / total) * 100) : 0) + '%"></span></span>';
const sourceLine = () =>
  '<p class="muted c-source"><small>' +
  t('Údaje: ', 'Data: ') + '<a href="https://www.wikidata.org/" target="_blank" rel="noopener">Wikidata</a> (CC0). ' +
  e(t('Rarityfolio není aplikací žádného studia ani filmové databáze.', 'Rarityfolio is not an app of any studio or film database.')) +
  '</small></p>';
// The three kinds of sets: what the tab says, what stands above the best known ones, what the search box suggests.
const BY = () => ({
  director: [t('Režiséři', 'Directors'), t('Nejznámější režiséři', 'Best known directors'), t('Režisér, třeba Kubrick', 'A director, say Kubrick')],
  series: [t('Série', 'Film series'), t('Nejznámější série', 'Best known film series'), t('Série, třeba James Bond', 'A series, say James Bond')],
  award: [t('Ceny', 'Awards'), t('Ceny a jejich vítězové', 'Awards and their winners'), t('Cena, třeba Zlatá palma', 'An award, say Palme d\'Or')],
});
const byOf = (by) => (by === 'series' || by === 'award' ? by : 'director');

/* ---------------- The list of sets ---------------- */
const setSub = (x) =>
  [x.kind === 'director' ? x.life : '', x.seen + ' / ' + f(x.total), x.wanted ? t('chci vidět ', 'want to see ') + x.wanted : ''].filter(Boolean).join(' · ');
const setTile = (x) =>
  anchor('c-sets', { set: x.key },
    '<span class="c-set-text"><b>' + e(x.name) + '</b><small>' + e(setSub(x)) + '</small></span>' + progress(x.seen, x.total),
    'c-set f-set' + (x.seen ? ' is-started' : ''));
function setsHtml(r) {
  const none = r.q ? t('Nic takového v katalogu není', 'Nothing like that in the catalogue') : '';
  return (
    (r.started.length ? '<h2 class="c-subhead">' + e(t('Rozdělané', 'In progress')) + '</h2><div class="c-sets f-sets">' + r.started.map(setTile).join('') + '</div>' : '') +
    (r.sets.length
      ? '<h2 class="c-subhead">' + e(r.q ? t('Nalezeno', 'Found') : BY()[r.by][1]) + '</h2>' +
        '<div class="c-sets f-sets">' + r.sets.map(setTile).join('') + '</div>' +
        (r.total > r.sets.length + r.started.length && !r.q
          ? '<p class="muted a-more"><small>' + e(t('Dalších {0} najdeš hledáním podle jména.', 'Find {0} more by searching by name.', [f(r.total - r.sets.length)])) + '</small></p>'
          : '')
      : none ? empty(none, '', '', 'search') : '')
  );
}
const setsUrl = (by, q) => 'v2/film/sets?sp=' + sp() + '&by=' + by + '&lang=' + state.lang + (q ? '&q=' + encodeURIComponent(q) : '');

export async function filmSetsView(q) {
  if (activeSpace().preset !== FILM_SEEN) return empty(t('Jen ve sbírce viděných filmů', 'Only in a collection of films you have seen'), '', '', 'film');
  if (q.set) return setPage(q);
  const by = byOf(q.by);
  const r = await api(setsUrl(by, q.q));
  if (!r.works) return pageHead({ title: SETS() }) + empty(t('Katalog filmů tu zatím není', 'The film catalogue is not here yet'), '', '', 'film');
  const names = BY();
  const tab = (key, n) => anchor('c-sets', { by: key === 'director' ? undefined : key }, e(names[key][0]) + ' <b>' + f(n) + '</b>', key === by ? 'is-active' : '');
  return (
    pageHead({
      title: SETS(),
      sub: e(t('Všechno od jednoho režiséra, celá série nebo vítězové ceny. Odškrtávej, co už znáš.', 'Everything by one director, a whole series or the winners of an award. Tick what you have seen.')),
    }) +
    '<p class="a-count"><span class="chip ok">' + icon('check', 14) + e(SEEN() + ' ' + f(r.seen)) + '</span>' +
    (r.wanted ? anchor('c-wanted', {}, icon('heart', 14) + e(WANT() + ' ' + f(r.wanted)), 'chip') : '') + '</p>' +
    '<div class="a-bar"><nav class="segmented">' + tab('director', r.directors) + tab('series', r.series) + tab('award', r.awards) + '</nav>' +
    '<form class="searchbox a-search" data-film-find="' + by + '" role="search">' + icon('search', 18) +
    '<input class="input" type="search" name="q" enterkeyhint="search" autocomplete="off" value="' + e(q.q || '') + '" aria-label="' + e(t('Hledat sadu', 'Search sets')) +
    '" placeholder="' + e(names[by][2]) + '"></form></div>' +
    '<div data-film-sets>' + setsHtml(r) + '</div>' +
    sourceLine()
  );
}
// Typing filters the sets in place: the screen stays, the address keeps the word for "back".
let findTimer = 0;
let findSeq = 0;
document.addEventListener('input', (ev) => {
  const form = ev.target.closest?.('[data-film-find]');
  if (!form) return;
  clearTimeout(findTimer);
  findTimer = setTimeout(async () => {
    const by = form.dataset.filmFind;
    const q = ev.target.value.trim();
    const seq = ++findSeq;
    try {
      const r = await api(setsUrl(by, q));
      const box = document.querySelector('[data-film-sets]');
      if (seq !== findSeq || !box) return;
      box.innerHTML = setsHtml(r);
      history.replaceState(history.state, '', href('c-sets', { by: by === 'director' ? undefined : by, q: q || undefined }));
    } catch (err) {
      toast(message(err), { tone: 'error' });
    }
  }, 250);
});
document.addEventListener('submit', (ev) => ev.target.matches?.('[data-film-find]') && ev.preventDefault());

/* ---------------- One set ---------------- */
// The films on the screen, for the preview (no second question to the server).
let shown = new Map();
const KIND_NAMES = () => ({ film: t('Filmy', 'Films'), short: t('Krátké filmy', 'Short films'), series: t('Seriály', 'TV series') });
const KIND_TAGS = () => ({ short: t('krátký film', 'short film'), series: t('seriál', 'TV show') });
const markButtons = (w, big = false) => {
  const cls = big ? 'btn' : 'btn btn-sm';
  if (w.owned)
    return anchor('c-item', { id: w.item }, icon('check', 16) + '<span>' + (w.owned > 1 ? w.owned + '× ' : '') + SEEN() + '</span>', cls + ' btn-ghost is-on', big ? 'data-film-close' : '');
  return (
    '<button type="button" class="' + cls + ' btn-primary" data-film-mark="owned" data-ref="' + e(w.ref) + '">' + icon('check', 16) + '<span>' + SEEN() + '</span></button>' +
    (w.wanted
      ? anchor('c-item', { id: w.wantedItem }, icon('heart', 16) + (big ? '<span>' + WANT() + '</span>' : ''), (big ? cls + ' btn-ghost' : 'icon-btn sm') + ' a-wanted', (big ? 'data-film-close ' : '') + 'aria-label="' + e(WANT()) + '" title="' + e(WANT()) + '"')
      : '<button type="button" class="' + (big ? cls + ' btn-ghost' : 'icon-btn sm') + '" data-film-mark="wanted" data-ref="' + e(w.ref) + '" aria-label="' + e(WANT()) + '" title="' + e(WANT()) + '">' +
        icon('heart', 16) + (big ? '<span>' + WANT() + '</span>' : '') + '</button>')
  );
};
/** One film of a set: its title and year, who made it where the set is not theirs, and the two buttons. */
function filmRow(w, setKind) {
  const sub = [w.year, setKind === 'director' ? '' : w.people.map((p) => p.name).slice(0, 2).join(', '), KIND_TAGS()[w.kind] || ''].filter(Boolean).join(' · ');
  return (
    '<article class="f-row' + (w.owned ? ' is-seen' : w.wanted ? ' is-wanted' : '') + '">' +
    '<button type="button" class="f-row-text" data-film-open="' + e(w.ref) + '"><b>' + e(w.title) + '</b><small>' + e(sub) + '</small></button>' +
    '<span class="f-row-act">' + markButtons(w) + '</span></article>'
  );
}

// Three kinds may not fit a phone and the bar scrolls sideways: the chosen kind must not start out
// of sight. The page is put in place by the app a moment after this module hands it over.
let bars = 0;
function showKind(bar, tries = 40) {
  requestAnimationFrame(() => {
    const nav = document.querySelector('.a-kinds[data-bar="f' + bar + '"]');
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
    'v2/film/set?sp=' + sp() + '&key=' + encodeURIComponent(q.set) + '&lang=' + state.lang + (only ? '&only=missing' : '') +
      (q.kind ? '&kind=' + encodeURIComponent(q.kind) : '') + (q.page ? '&page=' + encodeURIComponent(q.page) : ''),
  );
  const s = r.set;
  shown = new Map(r.works.map((w) => [w.ref, w]));
  // Films, short films and series apart, where the set has more than one of them.
  const names = KIND_NAMES();
  const kinds = Object.keys(names).filter((k) => s.kinds?.[k]);
  const kindTab = (k, name, n) => anchor('c-sets', { set: s.key, kind: k || undefined, only: only ? 'missing' : undefined }, e(name) + ' <b>' + f(n) + '</b>', (r.kind || '') === k ? 'is-active' : '');
  const bar = ++bars;
  const kindBar = kinds.length > 1 ? '<nav class="segmented a-kinds" data-bar="f' + bar + '">' + kindTab('', t('Vše', 'All'), s.total) + kinds.map((k) => kindTab(k, names[k], s.kinds[k].total)).join('') + '</nav>' : '';
  if (kindBar && r.kind) showKind(bar);
  return (
    pageHead({
      title: s.name,
      // One short line beside the button: the bar under it and the ticks say the rest.
      sub: e([s.kind === 'director' ? s.life : '', s.seen + ' / ' + f(s.total)].filter(Boolean).join(' · ')),
      back: ['c-sets', s.kind === 'director' ? {} : { by: s.kind }, SETS()],
      actions: anchor('c-sets', { set: s.key, kind: r.kind || undefined, ...(only ? {} : { only: 'missing' }) }, icon(only ? 'menu' : 'missing', 18) + '<span>' + (only ? t('Ukázat vše', 'Show all') : t('Jen neviděná', 'Unseen only')) + '</span>', 'btn btn-ghost'),
    }) +
    progress(s.seen, s.total) +
    kindBar +
    (r.works.length
      ? '<div class="f-list">' + r.works.map((w) => filmRow(w, s.kind)).join('') + '</div>' +
        pager('c-sets', { set: s.key, kind: r.kind || undefined, only: only ? 'missing' : undefined }, r.page, r.pages)
      : empty(t('Všechno už jsi tu viděl', 'You have seen it all'), '', '', 'check')) +
    '<p class="muted c-source"><small>' +
    e(s.kind === 'director'
      ? t('Filmy, které mají stránku na Wikipedii, a seriály, které vytvořil.', 'Films that have a Wikipedia page, and the series they created.')
      : s.kind === 'award'
        ? t('Vítězové, jak je vede Wikidata. Poslední ročník může chybět.', 'The winners as Wikidata lists them. The latest year may be missing.')
        : t('Filmy série, jak je vede Wikidata.', 'The films of the series as Wikidata lists them.')) +
    ' <a href="' + e(s.url) + '" target="_blank" rel="noopener">Wikidata</a></small></p>' +
    sourceLine()
  );
}

/** A film up close: what the catalogue knows, its sets one tap away, and the two buttons. */
function openFilm(w) {
  const row = (name, value) => (value ? '<div><dt>' + e(name) + '</dt><dd>' + value + '</dd></div>' : '');
  const links = (list) => list.map((x) => (x.key ? anchor('c-sets', { set: x.key }, e(x.name), '', 'data-film-close') : e(x.name))).join(', ');
  modal(
    '<div class="a-view">' +
      '<dl class="a-facts">' +
      row(t('Původní název', 'Original title'), w.original ? e(w.original) : '') +
      row(w.kind === 'series' ? t('Vytvořil', 'Created by') : t('Režie', 'Director'), links(w.people)) +
      row(t('Rok', 'Year'), w.year ? e(String(w.year)) : '') +
      row(t('Součást', 'Part of'), links(w.groups.filter((g) => g.kind === 'series'))) +
      row(t('Ocenění', 'Award'), links(w.groups.filter((g) => g.kind === 'award'))) +
      '</dl><p class="muted a-view-src"><small>' + t('Údaje: ', 'Data: ') + '<a href="' + e(w.url) + '" target="_blank" rel="noopener">Wikidata</a>' +
      (w.imdb ? ' · <a href="' + e(w.imdb) + '" target="_blank" rel="noopener">IMDb</a>' : '') + '</small></p>' +
      '<div class="sheet-foot a-view-act">' + markButtons(w, true) + '</div></div>',
    { title: w.title },
  );
}

document.addEventListener('click', async (ev) => {
  const open = ev.target.closest('[data-film-open]');
  if (open) {
    const w = shown.get(open.dataset.filmOpen);
    return void (w && openFilm(w));
  }
  if (ev.target.closest('[data-film-close]')) close();
  const b = ev.target.closest('[data-film-mark]');
  if (!b || b.disabled) return;
  ev.preventDefault();
  b.disabled = true;
  const state_ = b.dataset.filmMark;
  try {
    const it = await api('v2/film/mark', { space: sp(), ref: b.dataset.ref, state: state_, date: today(), lang: state.lang });
    if (it.title) offerUndo((state_ === 'wanted' ? WANT() : SEEN()) + ': ' + it.title, ctx);
    close();
    refresh();
  } catch (err) {
    toast(message(err), { tone: 'error' });
    b.disabled = false;
  }
});
