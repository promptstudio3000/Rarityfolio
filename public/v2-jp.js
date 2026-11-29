// P10 · Japanese cards and search across languages. Japanese sets live in the main catalogue
// (Expansions, ids "ja-…"); this module keeps the multilingual search, the species section and
// the page shown while Japanese cards are switched off.
import { state, t, e, f, icon, api, action, anchor, href, pageHead, empty, segmented, toast, money, bar, pct, cardTile, grid, jpOn } from './ui.js';

const cur = () => (state.lang === 'en' ? 'EUR' : 'CZK');
const go = (name, q) => {
  const h = href(name, q);
  if (location.hash !== h) location.hash = h;
};
const VARIANT = () => ({ normal: t('Normální', 'Normal'), holo: 'Holo', reverse: t('Reverzní', 'Reverse'), firstEdition: t('1. edice', '1st Ed.') });
const LANG = { de: 'DE', fr: 'FR', es: 'ES', it: 'IT', pt: 'PT', ja: 'JA', en: 'EN' };
const jpImage = (c) =>
  c.image
    ? '<img loading="lazy" decoding="async" referrerpolicy="no-referrer" alt="' + e(c.name) + '" src="' + e(/\.jpg$/.test(c.image) ? c.image : c.image + '/low.webp') + '">'
    : '<span class="v2-jp-blank"><b>' + e(c.number) + '</b><small>' + e(c.name) + '</small></span>';
const searchForm = (q = '') =>
  '<form data-form="v2-search" class="v2-copyline v2-search"><input class="input" name="q" type="search" minlength="2" value="' +
  e(q) +
  '" placeholder="' +
  e(jpOn() ? t('Např. Glurak, Dracaufeu, リザードン, ピカチュウ nebo SV2a 25', 'E.g. Glurak, Dracaufeu, リザードン, ピカチュウ or SV2a 25') : t('Např. Glurak, Dracaufeu, リザードン nebo ピカチュウ', 'E.g. Glurak, Dracaufeu, リザードン or ピカチュウ')) +
  '"><button class="btn btn-primary" type="submit">' +
  icon('search', 18) +
  '<span>' +
  t('Hledat', 'Search') +
  '</span></button></form>';

function jpCard(c, setName = '') {
  return (
    '<article class="v2-jp-card' +
    (c.qty ? ' is-owned' : '') +
    '" data-jp="' +
    e(c.id) +
    '"><span class="v2-jp-art">' +
    jpImage(c) +
    '</span><span class="v2-jp-meta"><b>' +
    anchor('card', { id: 'ja-' + c.id }, e(c.name)) +
    '</b><small>' +
    e([c.set + ' ' + c.number, c.en?.join(', '), c.rarity].filter(Boolean).join(' · ')) +
    '</small>' +
    (setName ? '<small>' + anchor('cards', { set: 'ja-' + c.set }, e(setName)) + '</small>' : '') +
    (c.value != null ? '<small class="v2-jp-price">' + money(c.value, cur()) + '</small>' : '') +
    '</span><span class="v2-jp-variants">' +
    c.variants
      .map(
        (v) =>
          '<span class="v2-jp-variant"><small>' +
          e(VARIANT()[v] || v) +
          '</small>' +
          action('v2-jp-add', icon('minus', 14), 'icon-btn sm', 'aria-label="' + e(t('Odebrat', 'Remove')) + '" data-card="' + e(c.id) + '" data-variant="' + v + '" data-delta="-1"') +
          '<b data-qty="' +
          v +
          '">' +
          (c.owned?.[v] || 0) +
          '</b>' +
          action('v2-jp-add', icon('plus', 14), 'icon-btn sm', 'aria-label="' + e(t('Přidat', 'Add')) + '" data-card="' + e(c.id) + '" data-variant="' + v + '" data-delta="1"') +
          '</span>',
      )
      .join('') +
    '</span></article>'
  );
}

/** Shown instead of a Japanese page while Japanese cards are off: one tap switches them on. */
const jpSwitch = (text) =>
  action('set-jp', icon('globe', 18) + '<span>' + text + '</span>', 'btn btn-primary', 'data-value="on" data-toast="1"');
export function jpOffView() {
  return (
    pageHead({ title: t('Japonské karty', 'Japanese cards') }) +
    '<section class="panel v2-jp-off">' +
    empty(
      t('Japonské karty máš vypnuté', 'Japanese cards are off'),
      t('Japonské edice najdeš na konci Edic. Dokud je nezapneš, nepočítají se do Chybí mi, hodnoty ani statistik. Tvoje japonská sbírka zůstává uložená.', 'Japanese sets are at the end of Expansions. Until you switch them on they do not count in Missing, value or stats. Your Japanese collection stays saved.'),
      jpSwitch(t('Zapnout japonské karty', 'Turn on Japanese cards')) + anchor('sets', {}, t('Edice', 'Expansions'), 'btn btn-ghost'),
      'globe',
    ) +
    '</section>'
  );
}

/* ---------- Japanese sets ---------- */
export async function jpView() {
  const d = await api('v2/jp-sets?currency=' + cur());
  const seriesBlock = (s, open) =>
    '<details class="panel v2-jp-series"' +
    (open ? ' open' : '') +
    '><summary class="panel-head"><h2>' +
    e(s.name) +
    ' <small class="muted">' +
    e(s.id) +
    '</small></h2>' +
    (s.detailed ? '<span class="chip ok">' + t('rarity a ceny', 'rarity & prices') + '</span>' : '<span class="chip">' + t('seznam karet', 'checklist') + '</span>') +
    '</summary><div class="list">' +
    s.sets
      .map(
        (x) =>
          '<a class="row" href="' +
          e(href('v2-jp-set', { id: x.id })) +
          '"><span class="row-icon v2-phase">' +
          e(x.id.slice(0, 5)) +
          '</span><span class="row-main"><span class="row-title">' +
          e(x.name) +
          '</span><span class="row-sub">' +
          e([x.id, x.released, f(x.cards) + ' ' + t('karet', 'cards')].filter(Boolean).join(' · ')) +
          '</span>' +
          (x.owned ? bar(x.owned, x.cards, x.name) : '') +
          '</span><span class="row-end">' +
          (x.owned ? '<b>' + pct(x.owned, x.cards) + '</b>' : '') +
          '</span></a>',
      )
      .join('') +
    '</div></details>';
  return (
    pageHead({
      title: t('Japonské karty', 'Japanese cards'),
      hint: ['jp', t('Japonské edice od roku 1996. Mají vlastní sbírku vedle té anglické.', 'Japanese sets since 1996. They have their own collection next to the English one.')],
    }) +
    '<section class="panel v2-dex-head"><div class="v2-goal-top"><span><b>' +
    f(d.owned.distinct) +
    '</b><small>' +
    t('různých japonských karet', 'distinct Japanese cards') +
    ' · ' +
    f(d.owned.cards) +
    ' ' +
    t('kusů', 'copies') +
    '</small></span><span class="v2-goal-pct">' +
    (d.owned.priced ? money(d.owned.value, cur(), 1000) : '—') +
    '</span></div>' +
    searchForm() +
    '</section>' +
    (d.series.length
      ? d.series.map((s, i) => seriesBlock(s, i < 2)).join('')
      : empty(t('Japonský katalog chybí', 'Japanese catalogue missing'), t('Na serveru není data/jp-catalog.json.gz.', 'data/jp-catalog.json.gz is missing on the server.'), '', 'globe')) +
    '<p class="fineprint v2-note">' +
    e(t('Zdroj: TCGdex (MIT), ceny z Cardmarketu přes TCGdex. Obrázky má TCGdex jen u části japonských karet.', 'Source: TCGdex (MIT); prices from Cardmarket via TCGdex. TCGdex has images for only part of the Japanese cards.')) +
    (d.built ? ' ' + e(t('Sestaveno ', 'Built ') + d.built.slice(0, 10) + '.') : '') +
    '</p>'
  );
}
export async function jpSetView(q) {
  const d = await api('v2/jp-set?id=' + encodeURIComponent(q.id || '') + '&currency=' + cur());
  const show = ['owned', 'missing'].includes(q.show) ? q.show : 'all';
  const list = d.cards.filter((c) => show === 'all' || (show === 'owned' ? c.qty : !c.qty));
  return (
    pageHead({
      back: ['v2-jp', {}, t('Japonské karty', 'Japanese cards')],
      eyebrow: [d.set.seriesName, d.set.id, d.set.released].filter(Boolean).join(' · '),
      title: e(d.set.name),
      sub: e(t('Máš ', 'You have ') + f(d.owned) + ' / ' + f(d.cards.length) + (d.value ? ' · ' + money(d.value, cur(), 1000) : '')),
    }) +
    '<section class="panel v2-dex-head">' +
    bar(d.owned, d.cards.length, d.set.name) +
    '</section><div class="v2-filters">' +
    segmented(
      [
        ['v2-jp-set', { id: d.set.id }, t('Vše', 'All'), show === 'all'],
        ['v2-jp-set', { id: d.set.id, show: 'missing' }, t('Chybí', 'Missing'), show === 'missing'],
        ['v2-jp-set', { id: d.set.id, show: 'owned' }, t('Mám', 'Owned'), show === 'owned'],
      ],
      t('Zobrazit', 'Show'),
    ) +
    '</div>' +
    (d.set.detailed ? '' : '<p class="fineprint">' + e(t('Starší éra: jen seznam karet bez rarit a cen. Každou kartu jde vést jako normální variantu.', 'Older era: checklist only, without rarity or prices; each card is tracked as the normal variant.')) + '</p>') +
    (list.length ? '<div class="v2-jp-grid">' + list.map((c) => jpCard(c)).join('') + '</div>' : empty(t('Nic tu není', 'Nothing here')))
  );
}

/* ---------- Search across languages ---------- */
export async function searchView(q) {
  const term = String(q.q || '').trim();
  const head = pageHead({
    title: t('Hledat ve všech jazycích', 'Search in all languages'),
    hint: ['search-all', t('Najdi kartu podle jména Pokémona v němčině, francouzštině, japonštině i dalších jazycích.', 'Find a card by the Pokémon’s name in German, French, Japanese and other languages.')],
  });
  if (term.length < 2) return head + '<section class="panel">' + searchForm(term) + '</section>';
  const jp = jpOn();
  // Japanese results always come, in their own group after the English ones (agreed 25. 11. 2026).
  const r = await api('v2/search-all?q=' + encodeURIComponent(term) + '&currency=' + cur());
  return (
    head +
    '<section class="panel">' +
    searchForm(term) +
    (r.species.length
      ? '<div class="v2-tags">' +
        r.species.map((s) => anchor('v2-species', { dex: s.dex }, icon('pokeball', 14) + '<span>#' + String(s.dex).padStart(4, '0') + ' ' + e(s.name) + (s.lang !== 'en' ? ' · ' + (LANG[s.lang] || s.lang) + ' ' + e(s.matched) : '') + '</span>', 'chip v2-trait')).join('') +
        '</div>'
      : '') +
    '</section>' +
    '<section class="panel"><div class="panel-head"><h2>' +
    t('Anglický katalog', 'English catalogue') +
    ' <small class="muted">' +
    f(r.en.length) +
    '</small></h2></div>' +
    (r.en.length ? grid(r.en.map((c, i) => cardTile(c, { index: i, dim: true }))) : '<p class="muted">' + t('Nic nenalezeno.', 'Nothing found.') + '</p>') +
    '</section>' +
    (r.jp.length || jp
      ? '<section class="panel"><div class="panel-head"><h2>' +
        t('Japonské karty', 'Japanese cards') +
        ' <small class="muted">' +
        f(r.jp.length) +
        '</small></h2></div>' +
        (r.jp.length ? '<div class="v2-jp-grid">' + r.jp.map((c) => jpCard(c, c.setName)).join('') + '</div>' : '<p class="muted">' + t('Nic nenalezeno.', 'Nothing found.') + '</p>') +
        (jp ? '' : '<p class="fineprint v2-note">' + t('Japonské karty máš vypnuté, do sbírky a hodnoty se nepočítají.', 'Japanese cards are off; they do not count in your collection or value.') + ' ' + action('set-jp', t('Zapnout', 'Turn on'), 'btn btn-ghost btn-sm', 'data-value="on" data-toast="1"') + '</p>') +
        '</section>'
      : '')
  );
}
/** Japanese cards of one Pokémon, for the species page. */
export async function jpSpeciesSection(dex) {
  if (!jpOn()) return '';
  const list = await api('v2/jp-species?dex=' + encodeURIComponent(dex) + '&currency=' + cur()).catch(() => []);
  if (!list.length) return '';
  return (
    '<section class="panel"><div class="panel-head"><h2>' +
    icon('globe', 18) +
    t('Japonské karty', 'Japanese cards') +
    ' <small class="muted">' +
    f(list.length) +
    '</small></h2></div><div class="v2-jp-grid">' +
    list.map((c) => jpCard(c, c.setName)).join('') +
    '</div></section>'
  );
}

export const jpActions = {
  'v2-jp-add': async (btn) => {
    try {
      const r = await api('v2/jp-holding', { card: btn.dataset.card, variant: btn.dataset.variant, delta: Number(btn.dataset.delta) });
      for (const card of document.querySelectorAll('[data-jp="' + CSS.escape(r.card) + '"]')) {
        const out = card.querySelector('[data-qty="' + r.variant + '"]');
        if (out) out.textContent = r.qty;
        const total = [...card.querySelectorAll('[data-qty]')].reduce((n, el) => n + Number(el.textContent || 0), 0);
        card.classList.toggle('is-owned', total > 0);
      }
    } catch (err) {
      toast(t('Nepodařilo se uložit', 'Could not save') + ' (' + err.message + ')');
    }
  },
};
export const jpForms = {
  'v2-search': (b) => go('v2-search', { q: String(b.q || '').trim() || undefined }),
};
