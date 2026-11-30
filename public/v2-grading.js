// P6 · grading: PSA certificate lookup that fills the certificate form, a calculator for whether
// grading pays off, and the list of saved certificates.
import { state, t, e, f, icon, api, action, anchor, href, pageHead, toast, money, photo, date, tr, approx } from './ui.js';
import { gradingCalc, serviceWarnings } from './v2-grading-math.js';
import { centeringPanel } from './v2-grade-centering.js';

let info = null; // last /v2/grading answer, for live recalculation
const m = (n) => (n == null || !Number.isFinite(n) ? '—' : money(n, info?.currency || 'CZK', 1000));
const pctText = (x) => Math.round(x * 100) + ' %';
const note = (n) => (!n ? '' : typeof n === 'string' ? n : (state.lang === 'cs' ? n.cs : tr(n.en) || n.cs) || '');
const go = (name, q) => {
  const h = href(name, q);
  if (location.hash !== h) location.hash = h;
};
const errors = {
  invalid_cert: ['Číslo certifikátu PSA má 5 až 12 číslic.', 'A PSA certificate number has 5 to 12 digits.'],
  quota_user: ['Dnešní limit ověření pro tvůj účet je vyčerpaný. Zkus to zítra.', 'Your lookups for today are used up. Try again tomorrow.'],
  quota_total: ['Denní limit ověření PSA pro celou aplikaci je vyčerpaný. Zkus to zítra.', 'The app’s PSA lookups for today are used up. Try again tomorrow.'],
  psa_unavailable: ['PSA teď neodpovídá. Zkus to později.', 'PSA is not responding. Try again later.'],
  invalid_token: ['Token vypadá neplatně.', 'The token looks invalid.'],
  graded_copy: ['Tento tisk ve sbírce nemáš, nebo už mají certifikát všechny jeho kusy.', 'You don’t own this printing, or every copy already has a certificate.'],
  certificate_exists: ['Tento certifikát už máš uložený.', 'This certificate is already saved.'],
  invalid_ebay_creds: ['Zadej platný eBay Client ID i Client Secret.', 'Enter both a valid eBay Client ID and Client Secret.'],
  ebay_auth_failed: ['eBay API odmítlo přihlašovací údaje. Zkontroluj Client ID a Secret.', 'eBay API rejected the credentials. Check Client ID and Secret.'],
  ebay_quota_user: ['Dnešní limit dotazů na eBay API pro tvůj účet je vyčerpaný.', 'Your daily eBay API lookup limit is used up.'],
  ebay_quota_total: ['Denní limit dotazů na eBay API pro celou aplikaci je vyčerpaný.', 'The app’s daily eBay API limit is used up.'],
};
const say = (err) => (errors[err?.message] ? t(...errors[err.message]) : t('Akci se nepodařilo dokončit', 'Could not complete the action') + (err?.message ? ' (' + err.message + ')' : ''));

/* ---------- PSA certificate ---------- */
function tokenBox(psa) {
  if (!psa.token) return '';
  const tk = psa.token;
  return (
    '<details class="v2-admin"><summary>' +
    icon('settings', 16) +
    t('PSA API · nastavení pro admina', 'PSA API · admin settings') +
    '</summary><p class="fineprint">' +
    e(
      t(
        'Token získáš po přihlášení na psacard.com/publicapi (zdarma 100 dotazů denně). Uloží se jen na server a zpátky se nezobrazí.',
        'Get a token after signing in at psacard.com/publicapi (free, 100 calls a day). It is stored on the server only and never shown again.',
      ),
    ) +
    '</p>' +
    (tk.set
      ? '<p>' +
        e(t('Nastaveno ', 'Set ') + tk.hint + (tk.source === 'env' ? t(' (proměnná PSA_TOKEN na serveru)', ' (PSA_TOKEN on the server)') : '')) +
        (tk.source === 'app' ? ' ' + action('v2-psa-token-clear', t('Odebrat', 'Remove'), 'v2-linkbtn') : '') +
        '</p>'
      : '') +
    (tk.source === 'env'
      ? ''
      : '<form data-form="v2-psa-token" class="v2-copyline"><input class="input" name="token" type="password" autocomplete="off" spellcheck="false" placeholder="' +
        e(t('Vlož token PSA', 'Paste the PSA token')) +
        '" required><button class="btn btn-secondary" type="submit">' +
        t('Uložit', 'Save') +
        '</button></form>') +
    '</details>'
  );
}
function certResult(r) {
  if (!r) return '';
  const verify = r.verify ? '<a href="' + e(r.verify) + '" target="_blank" rel="noopener noreferrer">' + t('Ověřit na psacard.com', 'Verify on psacard.com') + icon('external', 12) + '</a>' : '';
  if (r.error) return '<p class="v2-alert">' + e(say({ message: r.error })) + '</p>';
  if (r.available === false)
    return (
      '<p class="v2-alert">' +
      e(t('Ověření přes PSA je teď nedostupné.', 'PSA lookup is unavailable right now.')) +
      ' ' +
      verify +
      '</p><p class="fineprint">' +
      e(t('Certifikát můžeš uložit ručně v detailu karty přes ⋯ → Přidat certifikát.', 'You can still save the certificate by hand on the card page via ⋯ → Add certificate.')) +
      '</p>'
    );
  if (!r.found) return '<p class="v2-alert">' + e(t('PSA certifikát ' + r.cert + ' nenašla.', 'PSA has no certificate ' + r.cert + '.')) + ' ' + verify + '</p>';
  const i = r.info;
  const label = [i.year, i.brand, i.number ? '#' + i.number : '', i.variety].filter(Boolean).join(' · ');
  const head =
    '<div class="v2-cert"><span class="v2-cert-grade"><small>PSA</small><b>' +
    e(i.grade || '?') +
    '</b></span><span class="v2-cert-main"><b>' +
    e(i.subject || t('Bez názvu', 'Untitled')) +
    '</b><small>' +
    e(label) +
    '</small><small>' +
    e(
      [
        i.gradeText,
        i.population != null ? t('populace známky ', 'population ') + f(i.population) : '',
        i.populationHigher != null ? t('vyšší ', 'higher ') + f(i.populationHigher) : '',
        r.cached && r.fetched ? t('uloženo ', 'cached ') + date(r.fetched.slice(0, 10)) : '',
      ]
        .filter(Boolean)
        .join(' · '),
    ) +
    '</small>' +
    verify +
    '</span></div>';
  if (r.saved) return head + '<p class="v2-ok">' + icon('check', 16) + t('Tento certifikát už máš ve sbírce.', 'This certificate is already in your collection.') + '</p>';
  if (!r.candidates.length)
    return (
      head +
      '<p class="fineprint">' +
      e(t('Kartu jsme v katalogu nenašli. Japonské a starší karty katalog zatím nemá všechny.', 'We could not find the card in the catalogue; it does not have every Japanese or older card yet.')) +
      '</p>'
    );
  const first = r.candidates[0];
  return (
    head +
    '<form data-form="v2-psa-save" class="v2-cert-pick"><input type="hidden" name="certificate" value="' +
    e(r.cert) +
    '"><input type="hidden" name="grade" value="' +
    e(i.grade || '') +
    '"><p class="field-label">' +
    t('Ke kterému tisku certifikát patří?', 'Which printing is it?') +
    '</p>' +
    r.candidates
      .map(
        (c) =>
          '<div class="v2-cand"><span class="row-thumb">' +
          photo(c) +
          '</span><span class="row-main"><span class="row-title">' +
          anchor('card', { id: c.id }, e(c.name)) +
          ' <small class="muted">' +
          e(c.code + ' ' + c.number) +
          '</small></span><span class="row-sub">' +
          e(c.set_name + (c.released ? ' · ' + c.released.slice(0, 4) : '')) +
          '</span><span class="v2-tags">' +
          c.printings
            .map(
              (p) =>
                '<label class="choice"><input type="radio" name="printing" value="' +
                e(p.id) +
                '"' +
                (c === first && p.id === c.suggested ? ' checked' : '') +
                ' required><span>' +
                e([p.variant, p.edition].filter(Boolean).join(' · ')) +
                (p.owned ? ' · ' + t('máš ', 'own ') + p.owned : '') +
                '</span></label>',
            )
            .join('') +
          '</span></span></div>',
      )
      .join('') +
    '<div class="v2-actions"><button class="btn btn-primary" type="submit">' +
    icon('award', 18) +
    '<span>' +
    t('Uložit certifikát PSA ', 'Save PSA certificate ') +
    e(i.grade || '') +
    '</span></button></div><p class="fineprint">' +
    e(t('Certifikát jde uložit jen k tisku, který máš ve sbírce.', 'A certificate can only be saved to a printing you own.')) +
    '</p></form>'
  );
}
function psaPanel(psa, look, q) {
  return (
    '<section class="panel v2-psa"><div class="panel-head"><h2>' +
    icon('award', 18) +
    t('Ověřit certifikát PSA', 'Look up a PSA certificate') +
    '</h2></div>' +
    (psa.available
      ? '<form data-form="v2-psa" class="v2-copyline"><input class="input" name="cert" inputmode="numeric" autocomplete="off" pattern="[0-9 ]{5,14}" placeholder="' +
        e(t('Číslo certifikátu, např. 12345678', 'Certificate number, e.g. 12345678')) +
        '" value="' +
        e(q.cert || '') +
        '" required><button class="btn btn-secondary" type="submit">' +
        t('Ověřit', 'Look up') +
        '</button></form>'
      : '<a class="btn btn-secondary btn-sm" href="https://www.psacard.com/cert/" target="_blank" rel="noopener noreferrer">' +
        t('Ověřit na psacard.com', 'Verify on psacard.com') +
        icon('external', 14) +
        '</a>') +
    '<p class="fineprint">' +
    e(
      psa.available
        ? t('Dnes ti zbývá ' + psa.quota.left + ' z ' + psa.limits.user + ' ověření. Už ověřené certifikáty se limitu nepočítají.', psa.quota.left + ' of ' + psa.limits.user + ' lookups left today. Certificates looked up before don’t count.')
        : t('Ověření přímo v aplikaci teď není zapnuté. Číslo ověř na psacard.com a certifikát ulož ručně v detailu karty (⋯ → Přidat certifikát).', 'Lookup inside the app is not switched on. Verify the number on psacard.com and save the certificate by hand on the card page (⋯ → Add certificate).'),
    ) +
    '</p>' +
    certResult(look) +
    tokenBox(psa) +
    '</section>'
  );
}

/* ---------- Calculator ---------- */
function services() {
  return info.services;
}
function ebayAdminBox(ebay) {
  if (!ebay?.creds) return '';
  const cr = ebay.creds;
  return (
    '<details class="v2-admin" style="margin-top:14px"><summary>' +
    icon('settings', 16) +
    t('eBay Browse API · nastavení pro admina', 'eBay Browse API · admin settings') +
    '</summary><p class="fineprint">' +
    e(
      t(
        'Klíče získáš v eBay Developers Program (developer.ebay.com → Application Keys → OAuth Client ID a Client Secret; zdarma 5 000 dotazů denně). Ukládají se jen na server.',
        'Get keys from the eBay Developers Program (developer.ebay.com → Application Keys → OAuth Client ID & Secret; free 5,000 calls/day). Stored on the server only.',
      ),
    ) +
    '</p>' +
    (cr.set
      ? '<p>' +
        e(
          t('Aktivní ', 'Active ') +
            cr.hint +
            ' (' +
            cr.env +
            (cr.source === 'env' ? t(', proměnné EBAY_CLIENT_ID / EBAY_CLIENT_SECRET', ', env EBAY_CLIENT_ID / EBAY_CLIENT_SECRET') : '') +
            ')',
        ) +
        (cr.source === 'app' ? ' ' + action('v2-ebay-creds-clear', t('Odebrat', 'Remove'), 'v2-linkbtn') : '') +
        '</p>'
      : '') +
    (cr.source === 'env'
      ? ''
      : '<form data-form="v2-ebay-creds" class="form-grid" style="margin-top:8px"><input class="input" name="clientId" autocomplete="off" spellcheck="false" placeholder="EBAY_CLIENT_ID" required><input class="input" name="clientSecret" type="password" autocomplete="off" spellcheck="false" placeholder="EBAY_CLIENT_SECRET" required><div class="form-actions"><select class="select sm" name="env"><option value="production">Production</option><option value="sandbox">Sandbox</option></select><button class="btn btn-secondary btn-sm" type="submit">' +
        t('Uložit klíče', 'Save keys') +
        '</button></div></form>') +
    '</details>'
  );
}
function ebayCompsStrip(card, ebay) {
  if (!card) return '';
  const grades = ebay?.grades || {};
  const g10 = grades['10'];
  const g9 = grades['9'];
  const g8 = grades['8'];
  const chips = [
    g10 ? '<span class="chip ok">PSA 10 · ' + e(m(g10.median)) + ' <small>(' + g10.samples + '×)</small></span>' : '',
    g9 ? '<span class="chip">PSA 9 · ' + e(m(g9.median)) + ' <small>(' + g9.samples + '×)</small></span>' : '',
    g8 ? '<span class="chip">PSA 8 · ' + e(m(g8.median)) + ' <small>(' + g8.samples + '×)</small></span>' : '',
  ]
    .filter(Boolean)
    .join('');
  const links = (g10?.items || [])
    .slice(0, 3)
    .map(
      (it) =>
        '<a class="btn btn-ghost btn-sm" target="_blank" rel="noopener noreferrer" href="' +
        e(it.url) +
        '">' +
        icon('external', 12) +
        '<span>' +
        e(money(it.amount, it.currency)) +
        '</span></a>',
    )
    .join('');
  if (!chips && !ebay?.enabled) return '';
  return (
    '<div class="v2-ebay-strip" style="margin:10px 0"><div class="chip-row">' +
    (chips || '<span class="chip">' + e(t('eBay API připraveno', 'eBay API ready')) + '</span>') +
    (ebay?.enabled
      ? action(
          'v2-ebay-fetch',
          icon('refresh', 14) + '<span>' + e(chips ? t('Aktualizovat z eBay', 'Refresh from eBay') : t('Načíst reálné ceny z eBay', 'Load real eBay prices')) + '</span>',
          'btn btn-secondary btn-sm',
          'data-card="' + e(card.id) + '"',
        )
      : '') +
    links +
    '</div>' +
    (chips
      ? '<p class="fineprint">' +
        e(
          t(
            'Reálný medián aktivních nabídek přes oficiální eBay Browse API (očištěný o extrémy' + (ebay.observed ? ', ' + date(ebay.observed.slice(0, 10)) : '') + ').',
            'Real median of active listings via the official eBay Browse API (outlier-trimmed' + (ebay.observed ? ', ' + date(ebay.observed.slice(0, 10)) : '') + ').',
          ),
        ) +
        '</p>'
      : '') +
    '</div>'
  );
}
function calcPanel(q, ebayStatus) {
  const card = info.card;
  const ebay = { ...(ebayStatus || {}), ...(info.ebay || {}) };
  // AI grading (G5) opens the calculator with the measured printing and chance of a 10.
  const pick = card ? card.printings.find((p) => p.id === q.printing) || card.printings.find((p) => p.owned && p.value != null) || card.printings.find((p) => p.value != null) || card.printings[0] : null;
  const svc = services()[0];
  const groups = [...new Set(services().map((s) => s.company))];
  const real10 = ebay.grades?.['10']?.median;
  const real9 = ebay.grades?.['9']?.median;
  const v10Init = q.v10 != null && q.v10 !== '' ? q.v10 : real10 != null ? Math.round(real10) : '';
  const v9Init = q.v9 != null && q.v9 !== '' ? q.v9 : real9 != null ? Math.round(real9) : '';
  return (
    '<section class="panel v2-calc" id="calc"><div class="panel-head"><h2>' +
    icon('up', 18) +
    t('Vyplatí se grading?', 'Is grading worth it?') +
    '</h2></div>' +
    (card
      ? '<div class="v2-cand v2-calc-card"><span class="row-thumb">' +
        photo(card) +
        '</span><span class="row-main"><span class="row-title">' +
        anchor('card', { id: card.id }, e(card.name)) +
        ' <small class="muted">' +
        e(card.code + ' ' + card.number) +
        '</small></span><span class="row-sub">' +
        e(card.set_name) +
        '</span></span></div>' +
        ebayCompsStrip(card, ebay)
      : // Without a card the form is all typing: it waits folded under the list of cards worth sending.
        '<p class="fineprint">' +
        e(t('Vyber kartu ze seznamu výše nebo z jejího detailu (⋯ → Grading) a tržní cena se doplní sama.', 'Pick a card from the list above or from its page (⋯ → Grading) and the market price fills in by itself.')) +
        '</p><details class="disclosure v2-calc-manual"' + (q.raw ? ' open' : '') + '><summary>' + icon('edit', 16) + '<span>' + t('Spočítat ručně', 'Work it out by hand') + '</span>' + icon('down', 18) + '</summary><div>') +
    '<form data-form="v2-calc" class="v2-calc-form">' +
    (card
      ? '<label class="field"><span class="field-label">' +
        t('Tisk', 'Printing') +
        '</span><select class="input" name="printing">' +
        card.printings
          .map(
            (p) =>
              '<option value="' +
              e(p.id) +
              '"' +
              (p === pick ? ' selected' : '') +
              '>' +
              e([p.variant, p.edition].filter(Boolean).join(' · ') + (p.value != null ? ' · ' + money(p.value, info.currency) : '') + (p.owned ? ' · ' + t('máš ', 'own ') + p.owned : '')) +
              '</option>',
          )
          .join('') +
        '</select></label>'
      : '') +
    '<div class="v2-pair">' +
    num('raw', t('Cena bez gradingu', 'Raw value') + ' (' + (info?.currency === 'EUR' ? '€' : 'Kč') + ')', pick?.value ?? '', t('za kolik kartu prodáš teď, tržní reference', 'what the card sells for now, market reference')) +
    '<label class="field"><span class="field-label">' +
    t('Služba', 'Service') +
    '</span><select class="input" name="service">' +
    groups
      .map(
        (g) =>
          '<optgroup label="' +
          e(g) +
          '">' +
          services()
            .filter((s) => s.company === g)
            .map((s) => '<option value="' + s.id + '"' + (s === svc ? ' selected' : '') + '>' + e(s.company + ' · ' + s.tier + ' · ' + money(s.value, info.currency)) + '</option>')
            .join('') +
          '</optgroup>',
      )
      .join('') +
    '</select></label>' +
    num('cards', t('Karet v zásilce', 'Cards in the order'), 1) +
    num('shipping', t('Doprava a pojištění za zásilku', 'Shipping & insurance per order') + ' (' + (info?.currency === 'EUR' ? '€' : 'Kč') + ')', svc?.shippingValue ?? '', t('tam i zpět, dělí se mezi karty', 'both ways, split across the cards')) +
    num('p10', t('Šance na 10 (%)', 'Chance of a 10 (%)'), q.p10 != null && q.p10 !== '' ? q.p10 : 30, q.p10 != null && q.p10 !== '' ? t('z AI gradingu karty', 'from the card’s AI grading') : t('podle stavu karty', 'depends on condition')) +
    // The grading wizard passes its rough slab values; real eBay API comps take precedence when loaded.
    num('v10', t('Cena v 10', 'Value as a 10') + ' (' + (info?.currency === 'EUR' ? '€' : 'Kč') + ')', v10Init, real10 != null && !q.v10 ? t('medián z oficiálního eBay API', 'median from the official eBay API') : q.v10 ? t('odhad z gradingu, lze přepsat cenou z eBay', 'estimate from grading, replace with eBay comps') : t('z eBay API nebo prodaných aukcí slabů v 10', 'from eBay API or sold 10 slabs')) +
    num('v9', t('Cena, když nevyjde 10', 'Value if not a 10') + ' (' + (info?.currency === 'EUR' ? '€' : 'Kč') + ')', v9Init, real9 != null && !q.v9 ? t('medián PSA 9 z eBay API', 'PSA 9 median from eBay API') : t('prázdné = jako bez gradingu', 'empty = same as raw')) +
    '</div></form><div class="v2-calc-result" aria-live="polite"></div>' +
    (card ? '' : '</div></details>') +
    ebayAdminBox(ebayStatus) +
    '</section>'
  );
}
const num = (name, caption, value, hint = '') =>
  '<label class="field"><span class="field-label">' +
  e(caption) +
  '</span><input class="input" name="' +
  name +
  '" type="number" inputmode="decimal" min="0" step="any" value="' +
  e(value) +
  '">' +
  (hint ? '<small class="field-hint">' + e(hint) + '</small>' : '') +
  '</label>';

function result(form) {
  const b = Object.fromEntries(new FormData(form));
  const s = services().find((x) => x.id === b.service) || services()[0];
  if (!s) return '';
  const raw = Number(b.raw);
  if (!(raw >= 0) || b.raw === '') return '<p class="muted">' + t('Zadej cenu karty bez gradingu.', 'Enter the raw value of the card.') + '</p>';
  const r = gradingCalc({ raw, fee: s.value, shipping: b.shipping === '' ? 0 : Number(b.shipping), cards: b.cards, p10: Number(b.p10) / 100, v10: b.v10 === '' ? null : Number(b.v10), v9: b.v9 === '' ? null : Number(b.v9) });
  const warn = serviceWarnings(s, { v10: b.v10, raw, cards: b.cards })
    .map(
      (w) =>
        '<li>' +
        e(
          {
            over_max: t('Hodnota karty přesahuje limit úrovně ' + s.tier + ' (' + m(s.max) + '). Zvol vyšší úroveň.', 'The card is worth more than the ' + s.tier + ' limit (' + m(s.max) + '). Choose a higher tier.'),
            min_cards: t('Tato služba chce aspoň ' + s.min_cards + ' karet v zásilce.', 'This service needs at least ' + s.min_cards + ' cards per order.'),
            shipping_unknown: t('Cenu dopravy a pojištění doplň sám, ' + s.company + ' ji pro EU nezveřejňuje.', 'Add shipping and insurance yourself; ' + s.company + ' does not publish it for the EU.'),
          }[w],
        ) +
        '</li>',
    )
    .join('');
  const verdict = r.verdict
    ? '<span class="chip ' + { yes: 'ok', close: 'warn', no: '' }[r.verdict] + ' v2-verdict">' + { yes: t('Vyplatí se', 'Worth it'), close: t('Na hraně', 'Borderline'), no: t('Nevyplatí se', 'Not worth it') }[r.verdict] + '</span>'
    : '';
  const ten = s.company + ' 10';
  return (
    '<div class="v2-calc-out"><div class="v2-calc-stat"><small>' +
    t('Grading na kartu', 'Grading per card') +
    '</small><b>' +
    m(r.cost) +
    '</b><small>' +
    e(note(s.turnaround)) +
    '</small></div><div class="v2-calc-stat"><small>' +
    t('Musí se prodat v ', 'Must sell as ') +
    e(ten) +
    t(' aspoň za', ' for at least') +
    '</small><b>' +
    m(r.needV10) +
    '</b><small>' +
    t('při šanci ', 'at a ') +
    e(b.p10 || 0) +
    t(' % na 10', ' % chance of a 10') +
    '</small></div>' +
    (r.expected != null
      ? '<div class="v2-calc-stat"><small>' +
        t('Očekávaný zisk proti prodeji bez gradingu', 'Expected gain over selling raw') +
        '</small><b class="v2-pl ' +
        (r.profit > 0 ? 'up' : r.profit < 0 ? 'down' : '') +
        '">' +
        (r.profit > 0 ? '+' : '') +
        m(r.profit) +
        '</b><small>' +
        (r.needP10 != null ? t('potřebná šance na 10: ', 'needed chance of a 10: ') + pctText(r.needP10) : '') +
        '</small></div>'
      : '<div class="v2-calc-stat"><small>' + t('Doplň cenu v 10', 'Add the value as a 10') + '</small><b>—</b><small>' + t('pak spočítáme zisk', 'to see the expected gain') + '</small></div>') +
    '</div>' +
    verdict +
    (warn ? '<ul class="v2-warn">' + warn + '</ul>' : '') +
    '<p class="fineprint">' +
    e(
      s.company +
        ' ' +
        s.tier +
        ' · ' +
        (s.office || '') +
        ' · ' +
        (s.status === 'official' ? t('ceník společnosti', 'company price list') : t('ceník z přehledů, ověř před odesláním', 'price from comparison sites, check before sending')) +
        ' · ' +
        t('ověřeno ', 'checked ') +
        info.checked +
        (s.currency === 'GBP' && info.gbp ? ' · GBP ' + t('kurzem ČNB ', 'at ČNB rate ') + info.gbp.rate + ' (' + info.gbp.date + ')' : '') +
        (note(s.note) ? ' · ' + note(s.note) : '') +
        (s.shipping ? ' · ' + t('doprava: ', 'shipping: ') + note(s.shipping.note) : ''),
    ) +
    ' ' +
    s.sources.map((u) => '<a href="' + e(u) + '" target="_blank" rel="noopener noreferrer">' + e(new URL(u).hostname.replace(/^www\./, '')) + '</a>').join(' · ') +
    '</p>'
  );
}
function refresh(form) {
  const out = form.closest('.v2-calc')?.querySelector('.v2-calc-result');
  if (out) out.innerHTML = result(form);
}

/* ---------- Cards worth sending ---------- */
const WORTH = { from: 20, rows: 5 }; // USD or EUR per copy, the line the card page uses for its Grading panel
/**
 * The most valuable owned cards without a certificate: the page starts with what the collector
 * can do, the calculator opens with the card and its price filled in.
 */
function worthPanel(cards, grades) {
  const graded = new Set(grades.map((g) => g.card_id));
  const rows = cards.filter((c) => c.sort_price && c.sort_price.amount >= WORTH.from && !graded.has(c.id)).slice(0, WORTH.rows);
  if (!rows.length) return '';
  return (
    '<section class="panel v2-worth"><div class="panel-head"><h2>' +
    icon('sparkles', 18) +
    t('Co se vyplatí poslat', 'Worth sending') +
    '</h2></div><p class="fineprint">' +
    e(t('Tvoje nejcennější karty bez certifikátu. Klepnutím spočítáš, jestli se u nich grading vyplatí.', 'Your most valuable cards without a certificate. Tap one to work out whether grading pays off.')) +
    '</p><div class="list">' +
    rows
      .map((c) =>
        anchor(
          'grades',
          { card: c.id },
          '<span class="row-thumb">' + photo(c) + '</span><span class="row-main"><span class="row-title">' + e(c.name) +
            '</span><span class="row-sub">' + e([c.code, c.number].filter(Boolean).join(' · ')) + (c.copies > 1 ? ' · ' + f(c.copies) + '×' : '') +
            '</span></span><span class="row-end"><b>' + e(approx(c.sort_price.amount, c.sort_price.currency, { short: true })) + '</b>' + icon('right', 16) + '</span>',
          'row',
        ),
      )
      .join('') +
    '</div></section>'
  );
}

/* ---------- Saved certificates ---------- */
function gradesPanel(grades) {
  return (
    '<section class="panel"><div class="panel-head"><h2>' +
    icon('award', 18) +
    t('Moje certifikáty', 'My certificates') +
    '</h2></div>' +
    (grades.length
      ? '<div class="list">' +
        grades
          .map(
            (g) =>
              '<div class="row"><span class="row-icon v2-phase">' +
              e(g.grade) +
              '</span><span class="row-main"><span class="row-title">' +
              anchor('card', { id: g.card_id }, e(g.name)) +
              '</span><span class="row-sub">' +
              e([g.company + ' ' + g.grade, g.variant, '#' + g.certificate].filter(Boolean).join(' · ')) +
              '</span></span><span class="row-end">' +
              (g.has_photo
                ? '<a href="/api/grade-photo?id=' + g.id + '" target="_blank"><img class="cert-thumb" src="/api/grade-photo?id=' + g.id + '" alt="' + t('Certifikát', 'Certificate') + '"></a>'
                : '') +
              (g.company.toUpperCase() === 'PSA'
                ? '<a href="https://www.psacard.com/cert/' + e(encodeURIComponent(g.certificate)) + '" target="_blank" rel="noopener noreferrer">psacard.com' + icon('external', 12) + '</a>'
                : '') +
              action('ungrade', icon('x', 18), 'icon-btn sm', 'aria-label="' + t('Odpojit', 'Detach') + '" data-id="' + g.id + '"') +
              '</span></div>',
          )
          .join('') +
        '</div>'
      : '<p class="muted">' + e(t('Zatím žádné. Ověř certifikát PSA výše, nebo ho ulož v detailu karty.', 'None yet. Look up a PSA certificate above or save one on a card page.')) + '</p>')
  );
}

export async function gradingView(q) {
  const currency = state.lang === 'cs' ? 'CZK' : 'EUR';
  const [data, psa, ebaySt, grades, centering, worth] = await Promise.all([
    api('v2/grading?' + new URLSearchParams({ currency, ...(q.card ? { card: q.card } : {}) })),
    api('v2/psa-status'),
    api('v2/ebay-status').catch(() => ({ enabled: false })),
    api('grades').catch(() => []),
    centeringPanel(), // AI grading G1: centering tool and saved measurements
    api('cards?mode=owned&sort=price-high&limit=12').catch(() => ({ rows: [] })),
  ]);
  info = data;
  const look = q.cert ? await api('v2/psa-cert?cert=' + encodeURIComponent(q.cert)).catch((err) => ({ error: err.message })) : null;
  return (
    pageHead({
      title: t('Grading', 'Grading'),
      hint: ['grading', t('Ohodnoť stav karty, ověř certifikát PSA a spočítej, jestli se ti grading vyplatí.', 'Grade a card’s condition, look up a PSA certificate and work out whether grading pays off.')],
      // Insurance inventory: binders, copies, notes, certificates with photos and prices (JSON).
      // On a phone only the icon: the page starts with grading, not with an export.
      actions: action('export', icon('download', 18) + '<span class="not-phone">' + t('Export inventáře', 'Export inventory') + '</span>', 'btn btn-secondary', 'aria-label="' + e(t('Export inventáře', 'Export inventory')) + '" title="' + e(t('JSON pro pojištění: alba, kusy, poznámky, certifikáty s fotkami a ceny', 'JSON for insurance: binders, copies, notes, certificates with photos and prices')) + '"'),
    }) +
    centering +
    worthPanel(worth.rows || [], grades) +
    calcPanel(q, ebaySt) +
    psaPanel(psa, look, q) +
    gradesPanel(grades)
  );
}
export function mountGrading(main) {
  const form = main.querySelector('form[data-form="v2-calc"]');
  if (!form) return;
  // Opened for a card (from the list above or a card page): the calculator is what was asked for.
  if (info?.card) main.querySelector('#calc')?.scrollIntoView({ block: 'start' });
  refresh(form);
  form.addEventListener('input', () => refresh(form));
}

export const gradingActions = {
  'v2-psa-token-clear': async (_btn, app) => {
    await api('v2/psa-token', { token: '' });
    toast(t('Token odebrán', 'Token removed'));
    await app.refresh();
  },
  'v2-ebay-creds-clear': async (_btn, app) => {
    await api('v2/ebay-creds', { clientId: '', clientSecret: '' });
    toast(t('eBay klíče odebrány', 'eBay keys removed'));
    await app.refresh();
  },
  'v2-ebay-fetch': async (btn, app) => {
    const card = btn.dataset.card;
    if (!card) return;
    btn.disabled = true;
    try {
      const cur = info?.currency || (state.lang === 'cs' ? 'CZK' : 'EUR');
      const res = await api('v2/ebay-graded?' + new URLSearchParams({ card, currency: cur, refresh: '1' }));
      const count = Object.keys(res.grades || {}).length;
      toast(count ? t('Načteny reálné ceny z eBay API', 'Loaded real eBay API prices') : t('Na eBay se nenašly odpovídající PSA nabídky', 'No matching PSA listings found on eBay'));
      await app.refresh();
    } catch (err) {
      toast(say(err));
    } finally {
      btn.disabled = false;
    }
  },
};
export const gradingForms = {
  'v2-calc': () => {}, // recalculates live; Enter must not submit anywhere
  'v2-psa': (b) => go('v2-grading', { ...Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || '')), cert: String(b.cert || '').replace(/\s+/g, '') }),
  'v2-psa-save': async (b, _form, app) => {
    try {
      await api('grade', { printing: b.printing, company: 'PSA', grade: b.grade, certificate: b.certificate, photo: '', mime: '' });
      toast(t('Certifikát uložen', 'Certificate saved'));
      await app.refresh();
    } catch (err) {
      toast(say(err));
    }
  },
  'v2-psa-token': async (b, form, app) => {
    try {
      await api('v2/psa-token', { token: b.token });
      form.reset();
      toast(t('Token uložen', 'Token saved'));
      await app.refresh();
    } catch (err) {
      toast(say(err));
    }
  },
  'v2-ebay-creds': async (b, form, app) => {
    try {
      await api('v2/ebay-creds', { clientId: b.clientId, clientSecret: b.clientSecret, env: b.env });
      form.reset();
      toast(t('eBay API klíče uloženy', 'eBay API keys saved'));
      await app.refresh();
    } catch (err) {
      toast(say(err));
    }
  },
};
export function gradingChange(el) {
  const form = el.closest('form[data-form="v2-calc"]');
  if (!form) return false;
  if (el.name === 'printing') {
    const p = info?.card?.printings.find((x) => x.id === el.value);
    form.elements.raw.value = p?.value ?? '';
  }
  if (el.name === 'service') {
    const s = services().find((x) => x.id === el.value);
    form.elements.shipping.value = s?.shippingValue ?? '';
  }
  refresh(form);
  return true;
}
