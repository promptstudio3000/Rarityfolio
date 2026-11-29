// V2 · richer sealed-product pages (panel inside the V1 product detail) and P7 pull statistics.
import { state, t, e, f, icon, api, action, anchor, href, pageHead, empty, toast, money, photo, bar, pct, cardTile, grid, date } from './ui.js';

const ITEM = () => ({
  sleeves: t('obaly na karty', 'card sleeves'),
  energy: t('energie', 'Energy cards'),
  dice: t('kostky', 'dice'),
  coin: t('mince', 'coin'),
  code: t('kód do Pokémon TCG Live', 'Pokémon TCG Live code'),
  box: t('krabice s přepážkami', 'storage box'),
  guide: t('průvodce a pravidla', 'guide & rules'),
  markers: t('žetony a počitadla', 'markers & counters'),
  playmat: t('hrací podložka', 'playmat'),
  figure: t('figurka', 'figure'),
  pin: t('odznak', 'pin'),
  binder: t('album', 'binder'),
  sticker: t('samolepky', 'stickers'),
  poster: t('plakát', 'poster'),
  art: t('art karta', 'art card'),
  deck: t('hrací balíček', 'ready-to-play deck'),
  other: t('další', 'other'),
});
const pctText = (p) => (p == null ? '—' : p >= 0.1 ? Math.round(p * 100) + ' %' : (p * 100).toFixed(1).replace('.', state.lang === 'en' ? '.' : ',') + ' %');
const oneIn = (n) => (n ? t('1 z ', '1 in ') + f(n) : '—');

/* ---------- Product detail panel ---------- */
function oddsLine(odds, packs) {
  if (!odds) return '';
  const rows = [];
  for (const s of odds.published || [])
    if (s.rate)
      rows.push(
        '<li><b>' +
          e(s.name || s.rarity) +
          '</b> · ' +
          oneIn(s.oneIn) +
          ' ' +
          t('balíčků', 'packs') +
          (packs ? ' · ' + t('v tomto balení ', 'in this product ') + pctText(1 - (1 - s.rate) ** packs) : '') +
          ' <small class="muted">(' +
          (s.kind === 'observed' ? t('studie, ', 'study, ') + f(s.packs) + ' ' + t('balíčků', 'packs') : t('odhad', 'estimate')) +
          ')</small></li>',
      );
  for (const c of odds.community?.enough ? odds.community.classes.slice(0, 6) : [])
    rows.push(
      '<li><b>' +
        e(c.rarity) +
        '</b> · ' +
        oneIn(c.oneIn) +
        ' ' +
        t('balíčků', 'packs') +
        (packs ? ' · ' + t('v tomto balení ', 'in this product ') + pctText(1 - (1 - c.rate) ** packs) : '') +
        ' <small class="muted">(' +
        t('komunita, ', 'community, ') +
        f(odds.community.packs) +
        ')</small></li>',
    );
  if (!rows.length) return '';
  return '<ul class="v2-odds">' + rows.join('') + '</ul>';
}
function productPanel(p) {
  const packs = p.packs
    .map((b) =>
      b.set
        ? '<div class="v2-pack-set"><div class="v2-holding-head"><span><b>' +
          f(b.count) +
          '× ' +
          t('balíček ', 'pack ') +
          e(b.set.name) +
          '</b><small>' +
          t('Máš ', 'You have ') +
          f(b.owned) +
          ' / ' +
          f(b.total) +
          ' ' +
          t('karet edice', 'cards of the set') +
          '</small></span>' +
          anchor('cards', { set: b.set.id }, t('Edice', 'Set'), 'btn btn-sm btn-ghost') +
          '</div>' +
          bar(b.owned, b.total, b.set.name) +
          (b.chase?.length
            ? '<p class="field-label">' +
              t('Nejcennější karty edice', 'Most valuable cards of the set') +
              '</p><div class="v2-minis">' +
              b.chase
                .map((c) => anchor('card', { id: c.id }, photo(c), 'v2-mini' + (c.copies ? ' is-owned' : ''), 'title="' + e(c.name + (c.ask != null ? ' · ' + money(c.ask, 'CZK') : '')) + '"'))
                .join('') +
              '</div>'
            : '') +
          oddsLine(b.odds, b.count) +
          '</div>'
        : '<div class="v2-pack-set"><b>' + f(b.count) + '× ' + t('balíček', 'pack') + (b.label ? ' · ' + e(b.label) : '') + '</b> <small class="muted">' + t('edici výrobce neuvádí', 'set not specified') + '</small></div>',
    )
    .join('');
  const promos = p.promos.length
    ? '<p class="field-label">' +
      t('Promo karty v balení', 'Promo cards inside') +
      (p.promos.some((x) => x.text && / or /i.test(x.text)) ? ' · ' + t('u „nebo“ je uvnitř jedna z nich', '“or” means one of them') : '') +
      '</p><div class="v2-promos">' +
      p.promos
        .map((x) =>
          x.card
            ? '<div class="v2-promo">' +
              cardTile({ ...x.card, copies: x.owned }, { dim: true }) +
              '<small>' +
              e(x.variant || '') +
              (x.owned ? ' · ' + t('máš ', 'own ') + x.owned : '') +
              (x.match === 'set' || x.match === 'name' ? ' · ' + t('nejbližší shoda podle jména', 'closest match by name') : '') +
              '</small></div>'
            : '<div class="v2-promo v2-promo-missing"><b>' + e(x.name) + '</b><small>' + t('v katalogu jsme kartu nenašli', 'not found in the catalogue') + '</small></div>',
        )
        .join('') +
      '</div>'
    : '';
  const deck = p.deck.length
    ? '<details class="v2-deck"><summary>' +
      t('Seznam karet balíčku', 'Deck list') +
      ' · ' +
      f(p.deck.reduce((n, d) => n + d.count, 0)) +
      ' ' +
      t('karet', 'cards') +
      '</summary><ul>' +
      p.deck.map((d) => '<li>' + d.count + '× ' + (d.card_id ? anchor('card', { id: d.card_id }, e(d.name)) : e(d.name)) + '</li>').join('') +
      '</ul></details>'
    : '';
  const items = p.items.length
    ? '<div class="v2-tags">' +
      p.items
        .filter((x) => x.kind !== 'other')
        .map((x) => '<span class="chip" title="' + e(x.text) + '">' + (x.count && x.count > 1 ? f(x.count) + ' × ' : '') + e(x.kind === 'deck' && x.cards ? x.cards + t('karetní ', '-card ') + ITEM().deck : ITEM()[x.kind] || x.kind) + '</span>')
        .join('') +
      '</div>'
    : '';
  const lines = p.lines.length
    ? '<details class="v2-deck"><summary>' +
      t('Seznam obsahu od výrobce (anglicky)', 'Contents list from the publisher') +
      '</summary><ul>' +
      p.lines.map((l) => '<li>' + e(l) + '</li>').join('') +
      '</ul></details>'
    : '';
  const related = p.related.length
    ? '<p class="field-label">' +
      t('Další balení edice', 'More products of the set') +
      '</p><div class="v2-tags">' +
      p.related.map((r) => anchor('products', { id: r.id }, e(r.kind + ' · ' + r.name), 'chip')).join('') +
      '</div>'
    : '';
  if (!packs && !promos && !items && !deck && !related) return '';
  return (
    '<div class="panel-head"><h2>' +
    icon('box', 18) +
    t('Co je uvnitř a které karty', 'What’s inside and which cards') +
    '<span class="chip accent v2-badge">V2</span></h2>' +
    (p.released ? '<small class="muted">' + t('Vydáno ', 'Released ') + date(p.released) + '</small>' : '') +
    '</div>' +
    packs +
    promos +
    deck +
    (items ? '<p class="field-label">' + t('Příslušenství', 'Accessories') + '</p>' + items : '') +
    lines +
    related +
    '<p class="fineprint">' +
    e(t('Obsah podle seznamu výrobce na TCGplayeru, karty propojené s katalogem. Šance z publikovaných studií a z balíčků sběratelů.', 'Contents from the publisher’s list on TCGplayer, cards linked to the catalogue. Odds from published studies and collectors’ packs.')) +
    ' <a href="' +
    e(p.source) +
    '" target="_blank" rel="noopener noreferrer">' +
    t('Zdroj', 'Source') +
    icon('external', 12) +
    '</a> · ' +
    anchor('v2-packs', {}, t('Statistiky balíčků', 'Pull statistics')) +
    '</p>'
  );
}
export async function mountProduct(main, q) {
  if (!q.id) return;
  const page = main.querySelector('.page[data-view="products"]');
  const anchorEl = page?.querySelector('.contents-list')?.closest('section') || page?.querySelector('section.panel');
  if (!anchorEl) return;
  let el = page.querySelector('[data-v2-product]');
  if (!el) {
    el = document.createElement('section');
    el.className = 'panel v2-product';
    el.dataset.v2Product = '';
    el.innerHTML = '<div class="sk sk-block" style="height:96px"></div>';
    anchorEl.after(el);
  }
  try {
    const p = await api('v2/product-info?id=' + encodeURIComponent(q.id));
    const html = productPanel(p);
    if (!el.isConnected) return;
    if (html) el.innerHTML = html;
    else el.remove();
  } catch {
    el.remove();
  }
}

/* ---------- P7 · pull statistics ---------- */
function table(rows, kind) {
  if (!rows.length) return '';
  return (
    '<div class="v2-table v2-odds-table" role="table"><div class="v2-tr v2-th" role="row"><span>' +
    t('Rarita', 'Rarity') +
    '</span><span>' +
    t('Šance na balíček', 'Per pack') +
    '</span><span>' +
    t('Interval 95 %', '95 % interval') +
    '</span><span>' +
    (kind === 'published' ? t('Vzorek', 'Sample') : t('Balíčků s kartou', 'Packs with it')) +
    '</span></div>' +
    rows
      .map(
        (r) =>
          '<div class="v2-tr" role="row"><span><b>' +
          e(r.name || r.rarity) +
          '</b>' +
          (r.name && r.rarity ? ' <small class="muted">' + e(r.rarity) + '</small>' : '') +
          '</span><span>' +
          pctText(r.rate) +
          ' · ' +
          oneIn(r.oneIn) +
          (r.specificOneIn ? '<small class="muted">' + t('konkrétní karta ', 'a specific card ') + oneIn(r.specificOneIn) + '</small>' : '') +
          '</span><span>' +
          (r.low != null ? pctText(r.low) + ' – ' + pctText(r.high) : '—') +
          '</span><span>' +
          (kind === 'published'
            ? (r.hits != null ? f(r.hits) + ' / ' : '') + (r.packs ? f(r.packs) : '—') + (r.source ? ' <a href="' + e(r.source) + '" target="_blank" rel="noopener noreferrer">' + icon('external', 12) + '</a>' : '')
            : f(r.packs)) +
          '</span></div>',
      )
      .join('') +
    '</div>'
  );
}
export async function packsView(q) {
  if (q.set) {
    const s = await api('v2/pack-stats?set=' + encodeURIComponent(q.set));
    const c = s.community;
    return (
      pageHead({
        back: ['v2-packs', {}, t('Statistiky balíčků', 'Pull statistics')],
        eyebrow: e(s.set.code + ' · ' + (s.set.released || '')),
        title: e(s.set.name),
        sub: e(t('Šance, že balíček obsahuje aspoň jednu kartu dané rarity, s 95% intervalem spolehlivosti (Wilson).', 'Chance that a pack contains at least one card of the rarity, with a 95 % confidence interval (Wilson).')),
        actions: anchor('cards', { set: s.set.id }, t('Edice', 'Set'), 'btn btn-secondary'),
      }) +
      '<section class="panel"><div class="panel-head"><h2>' +
      t('Publikované studie', 'Published studies') +
      '</h2></div>' +
      (s.published.length
        ? table(s.published, 'published') +
          (s.published.some((r) => r.reconstructed)
            ? '<p class="fineprint">' + e(t('Zdroj část čísel rekonstruuje ze sdružených otvírání více edic, ber je jako orientační.', 'The source reconstructs some figures from pooled openings across sets; treat them as indicative.')) + '</p>'
            : '')
        : '<p class="muted">' + t('Pro tuto edici zatím nemáme studii.', 'No study for this set yet.') + '</p>') +
      '</section><section class="panel"><div class="panel-head"><h2>' +
      t('Komunita Pokelandie', 'Pokelandia community') +
      '</h2><small class="muted">' +
      f(c.packs) +
      ' ' +
      t('balíčků', 'packs') +
      ' · ' +
      f(c.users) +
      ' ' +
      t('sběratelů', 'collectors') +
      '</small></div>' +
      (c.enough
        ? table(c.classes, 'community')
        : '<p class="muted">' +
          e(
            t(
              'Statistiky se ukážou od ' + s.threshold.packs + ' celých balíčků od ' + s.threshold.users + ' sběratelů, aby nebyly zavádějící.',
              'Statistics appear from ' + s.threshold.packs + ' complete packs by ' + s.threshold.users + ' collectors so they are not misleading.',
            ),
          ) +
          '</p>' +
          bar(Math.min(c.packs, s.threshold.packs), s.threshold.packs, t('Balíčky', 'Packs'))) +
      '</section><section class="panel"><div class="panel-head"><h2>' +
      t('Moje balíčky', 'My packs') +
      '</h2><small class="muted">' +
      f(s.mine.packs) +
      '</small></div>' +
      (s.mine.packs ? table(s.mine.classes, 'community') + '<p class="fineprint">' + e(t('Jen tvoje balíčky, malý vzorek kolísá.', 'Your packs only; small samples vary a lot.')) + '</p>' : '<p class="muted">' + t('Zatím žádný celý balíček.', 'No complete pack yet.') + '</p>') +
      '</section>'
    );
  }
  const d = await api('v2/pack-stats');
  return (
    pageHead({
      eyebrow: 'V2',
      title: t('Statistiky balíčků', 'Pull statistics'),
      sub: e(
        t(
          'Jak často padají vzácné karty: publikované studie a balíčky sběratelů zapsané při otevírání. Počítají se jen celé zapsané balíčky.',
          'How often rare cards come up: published studies and packs collectors logged while opening. Only fully logged packs count.',
        ),
      ),
    }) +
    '<section class="panel"><form data-form="v2-pack-consent" class="switch-form"><label class="switch-row"><span><b>' +
    t('Sdílet moje balíčky do statistik', 'Share my packs in the statistics') +
    '</b><small>' +
    e(t('Anonymně, jen počty karet podle rarity. Kdykoli vypneš.', 'Anonymous, only counts per rarity. Turn off any time.')) +
    '</small></span><input type="checkbox" role="switch" class="switch" name="share"' +
    (d.consent ? ' checked' : '') +
    '></label></form></section>' +
    '<section class="panel"><div class="panel-head"><h2>' +
    t('Edice se statistikami', 'Sets with statistics') +
    '</h2></div>' +
    (d.sets.length
      ? '<div class="list">' +
        d.sets
          .map(
            (s) =>
              '<a class="row" href="' +
              e(href('v2-packs', { set: s.id })) +
              '"><span class="row-icon v2-phase">' +
              e(s.code || s.id) +
              '</span><span class="row-main"><span class="row-title">' +
              e(s.name) +
              '</span><span class="row-sub">' +
              e(
                [s.studies ? t('studie: ', 'studies: ') + s.studies : '', s.community ? t('komunita: ', 'community: ') + s.community + ' ' + t('balíčků', 'packs') : '', s.mine ? t('moje: ', 'mine: ') + s.mine : '']
                  .filter(Boolean)
                  .join(' · '),
              ) +
              '</span></span></a>',
          )
          .join('') +
        '</div>'
      : '<p class="muted">' + t('Zatím žádná data.', 'No data yet.') + '</p>') +
    '</section><section class="panel"><div class="panel-head"><h2>' +
    t('Moje otevřené balíčky', 'My opened packs') +
    '</h2>' +
    anchor('scanner', {}, icon('scan', 16) + '<span>' + t('Otevřít balíček', 'Open a pack') + '</span>', 'btn btn-sm btn-secondary') +
    '</div>' +
    (d.packs.length
      ? '<p class="fineprint">' +
        e(t('Do statistik jde jen balíček, který jsi zapsal celý (všech 10 karet), s určenou edicí.', 'Only packs you logged in full (all cards) with a set count.')) +
        '</p><div class="list">' +
        d.packs
          .map(
            (p) =>
              '<form class="row v2-pack-row" data-form="v2-pack-meta"><input type="hidden" name="pack" value="' +
              p.id +
              '"><span class="row-main"><span class="row-title">#' +
              p.id +
              ' · ' +
              date(String(p.opened).slice(0, 10)) +
              ' · ' +
              f(p.cards) +
              ' ' +
              t('karet', 'cards') +
              '</span><span class="row-sub">' +
              e(p.set ? p.set.name : t('edice neurčena', 'set unknown')) +
              (p.inferred && p.meta_set && p.inferred !== p.meta_set ? ' · ' + t('karty spíš z ', 'cards mostly from ') + e(p.inferred) : '') +
              '</span></span><span class="row-end"><input type="hidden" name="set" value="' +
              e(p.set_id || '') +
              '"><label class="choice"><input type="checkbox" name="complete"' +
              (p.complete ? ' checked' : '') +
              (p.set_id ? '' : ' disabled') +
              '><span>' +
              t('celý', 'complete') +
              '</span></label></span></form>',
          )
          .join('') +
        '</div>'
      : '<p class="muted">' + e(t('Zatím jsi neotevřel žádný balíček přes skener.', 'You have not opened a pack with the scanner yet.')) + '</p>') +
    '</section>'
  );
}
export function packsChange(el, app) {
  const consent = el.closest('form[data-form="v2-pack-consent"]');
  if (consent) {
    api('v2/pack-consent', { share: el.checked })
      .then(() => toast(el.checked ? t('Sdílení zapnuto, díky!', 'Sharing on, thanks!') : t('Sdílení vypnuto', 'Sharing off')))
      .catch(() => app.refresh());
    return true;
  }
  const meta = el.closest('form[data-form="v2-pack-meta"]');
  if (meta) {
    const b = Object.fromEntries(new FormData(meta));
    api('v2/pack-meta', { pack: Number(b.pack), set: b.set || undefined, complete: !!b.complete })
      .then(() => toast(t('Uloženo', 'Saved')))
      .catch(() => app.refresh());
    return true;
  }
  return false;
}
export const packsForms = {
  'v2-pack-consent': () => {},
  'v2-pack-meta': () => {},
};
