// P2 · collection goals and CSV import.
import {
  state,
  t,
  e,
  f,
  goalName,
  icon,
  api,
  href,
  action,
  label,
  select,
  field,
  input,
  toggle,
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
  variants_required: ['Vyber aspoň jednu variantu.', 'Pick at least one variant.'],
  too_many_goals: ['Cílů může být nejvýš 50.', 'You can keep up to 50 goals.'],
  unknown_columns: [
    'V hlavičce chybí sloupce s názvem nebo číslem karty.',
    'The header has no column with a card name or number.',
  ],
  too_many_rows: ['Soubor má víc než 20 000 řádků.', 'The file has more than 20,000 rows.'],
  empty_csv: ['Soubor je prázdný.', 'The file is empty.'],
  ai_unavailable: ['Čtení snímků je teď nedostupné, zkus to později.', 'Reading screenshots is unavailable right now, try later.'],
  nothing_read: ['Na snímku jsem nenašel žádné karty. Zkus seznam nebo stránku edice.', 'No cards found on the screenshot. Try a list or a set page.'],
  try_later: ['Moc snímků najednou, zkus to za pár minut.', 'Too many screenshots at once, try again in a few minutes.'],
  invalid_image: ['Tenhle obrázek neumím přečíst.', 'This image cannot be read.'],
  sheet_url: ['Tohle není odkaz na Google tabulku.', 'This is not a Google Sheets link.'],
  sheet_not_public: ['Tabulka není veřejná. V Google Tabulkách zvol Sdílet → Kdokoli s odkazem.', 'The sheet is not public. In Google Sheets choose Share → Anyone with the link.'],
  sheet_unavailable: ['Google tabulku teď nevydal, zkus to za chvíli.', 'Google did not return the sheet, try again shortly.'],
  host_not_allowed: ['Odkaz vede mimo Google tabulky.', 'The link leads outside Google Sheets.'],
  too_large: ['Soubor je příliš velký.', 'The file is too large.'],
  bad_file: ['Soubor se nepodařilo přečíst. Ulož ho jako CSV a zkus to znovu.', 'The file could not be read. Save it as CSV and try again.'],
  import_closed: ['Import už byl dokončen nebo zrušen.', 'This import is already finished or cancelled.'],
  album_exists: ['Album s tímto názvem už máš.', 'You already have that binder.'],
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
      e(goalName(g.name)) +
      '</b><small>' +
      e([MODE()[g.mode][0], g.set?.code, g.album].filter(Boolean).join(' · ')) +
      '</small></span><span class="v2-goal-pct">' +
      pct(g.owned, g.total) +
      '</span></span>' +
      bar(g.owned, g.total, goalName(g.name)) +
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
  let picks = '';
  if (!goals.length) {
    const sets = await api('sets').catch(() => []);
    const close = sets
      .filter((s) => s.owned > 0 && s.owned < s.total)
      .sort((a, b) => a.total - a.owned - (b.total - b.owned))
      .slice(0, 3);
    if (close.length) {
      picks =
        '<div class="goal-picks"><p class="eyebrow">' +
        t('Nejblíž k dokončení', 'Closest to finishing') +
        '</p><div class="chip-row" style="justify-content:center">' +
        close
          .map((s) => {
            const left = s.total - s.owned;
            return action(
              'v2-goal-quick',
              icon('sparkles', 14) + '<span>' + e(s.name) + ' · ' + t('chybí ', 'missing ') + f(left) + '</span>',
              'btn btn-secondary btn-sm',
              'data-set="' + e(s.id) + '" data-name="' + e(s.name) + '"',
            );
          })
          .join('') +
        '</div></div>';
    }
  }
  return (
    pageHead({
      title: t('Cíle sbírky', 'Collection goals'),
      hint: ['goals', t('Vyber edici a co z ní chceš mít. Uvidíš, kolik ti zbývá.', 'Pick a set and what you want from it. You will see how much is left.')],
      actions: goals.length ? action('v2-goal-new', label('plus', t('Nový cíl', 'New goal')), 'btn btn-primary') : '',
    }) +
    (goals.length
      ? '<div class="v2-goal-grid">' + goals.map(goalCard).join('') + '</div>'
      : empty(
          t('Zatím žádný cíl', 'No goals yet'),
          t('Vyber edici a jak ji chceš mít kompletní.', 'Pick a set and how complete you want it.'),
          action('v2-goal-new', label('plus', t('Nový cíl', 'New goal')), 'btn btn-primary') + picks,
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
      title: goalName(g.name),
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
    bar(g.owned, g.total, goalName(g.name)) +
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

/* ---------- Moving from another app ---------- */
// How each app exports a collection, verified 2026-11-22 (MIGRACE-PLAN.md, section 1).
// `export`: free, paid (with the plan that includes it) or none.
const SOURCES = () => [
  {
    id: 'collectr',
    name: 'Collectr',
    export: 'paid',
    plan: 'Collectr Pro',
    steps: [
      t('V aplikaci otevři Portfolio → ⋯ → Export.', 'In the app open Portfolio → ⋯ → Export.'),
      t('CSV ti přijde e-mailem a obsahuje všechna portfolia.', 'The CSV arrives by e-mail and covers every portfolio.'),
      t('Nahraj ho sem. Portfolia můžeš převést jako samostatná alba.', 'Upload it here. Portfolios can become separate binders.'),
    ],
  },
  {
    id: 'tcgplayer',
    name: 'TCGplayer',
    export: 'free',
    steps: [
      t('V aplikaci TCGplayer zapni v nastavení export e-mailem jako CSV.', 'In the TCGplayer app set e-mail export to CSV in Settings.'),
      t('Otevři seznam → ⋯ → Send via Email. Každý seznam se posílá zvlášť.', 'Open a list → ⋯ → Send via Email. Each list is sent on its own.'),
      t('V nastavení výstupu CSV nech zapnuté Product ID, párování bude přesné.', 'Keep Product ID switched on in the CSV output settings for exact matches.'),
    ],
  },
  {
    id: 'pricecharting',
    name: 'PriceCharting',
    export: 'free',
    steps: [
      t('Na webu otevři účet → Settings → Export collection (zdarma jednou týdně).', 'On the website open your account → Settings → Export collection (free once a week).'),
      t('Přijde ZIP e-mailem. Rozbal ho a nahraj CSV.', 'A ZIP arrives by e-mail. Unzip it and upload the CSV.'),
      t('Převezmou se počty, nákupní ceny, data, složky a certifikáty, ceny PriceChartingu ne.', 'Quantities, purchase prices, dates, folders and certificates come over, PriceCharting prices do not.'),
    ],
  },
  {
    id: 'dex',
    name: 'Dex',
    export: 'paid',
    plan: 'Dex+',
    steps: [
      t('V aplikaci na iOS otevři Nastavení → Data → Export Collection.', 'In the iOS app open Settings → Data → Export Collection.'),
      t('Nahraj soubor sem. Oddělovač ; se pozná sám.', 'Upload the file here. The ; delimiter is detected automatically.'),
    ],
  },
  {
    id: 'tcgcollector',
    name: 'TCG Collector',
    export: 'paid',
    plan: 'TCG Collector Premium',
    steps: [
      t('Export dat najdeš v nastavení účtu.', 'The data export is in your account settings.'),
      t('Nahraj CSV sem. Opakované řádky se sečtou, japonské karty půjdou do japonské sbírky.', 'Upload the CSV here. Repeated rows add up, Japanese cards go to your Japanese collection.'),
    ],
  },
  {
    id: 'cardmarket',
    name: 'Cardmarket',
    export: 'free',
    steps: [
      t('Cardmarket sbírku nevede. Prodejci si stáhnou export vlastní nabídky (Stock).', 'Cardmarket keeps no collection. Sellers can download their own stock export.'),
      t('Nahraj ho sem. Jazyky z číselníku Cardmarketu se převedou, prodejní ceny ne.', 'Upload it here. Cardmarket language codes are converted, asking prices are not.'),
    ],
  },
  {
    id: 'dragonshield',
    name: 'Dragon Shield Poké TCG Scanner',
    export: 'paid',
    plan: 'Premium',
    steps: [t('V aplikaci zvol Export → CSV.', 'In the app choose Export → CSV.'), t('Nahraj soubor sem.', 'Upload the file here.')],
  },
  {
    id: 'collx',
    name: 'CollX · Ludex',
    export: 'paid',
    plan: 'CollX Pro / Ludex Standard',
    steps: [
      t('CollX: export CSV v CollX Pro. Ludex: collections.ludex.com → Settings → Export.', 'CollX: CSV export in CollX Pro. Ludex: collections.ludex.com → Settings → Export.'),
      t('Sloupce poznáme podle hlavičky. Co se nespáruje, vyřešíš v náhledu.', 'Columns are recognised from the header. Anything unmatched can be fixed in the preview.'),
    ],
  },
  { id: 'pokellector', name: 'Pokellector', export: 'none', steps: [] },
  { id: 'pokecardex', name: 'Pokécardex', export: 'none', steps: [] },
  {
    id: 'sheet',
    name: t('Vlastní tabulka', 'My own spreadsheet'),
    export: 'free',
    steps: [
      t('Excel: Soubor → Uložit jako → CSV UTF-8. Google Tabulky: Soubor → Stáhnout → CSV. Numbers: Exportovat → CSV.', 'Excel: File → Save As → CSV UTF-8. Google Sheets: File → Download → CSV. Numbers: Export → CSV.'),
      t('Stačí sloupce s jménem nebo číslem karty, edicí a počtem. Varianta, stav, jazyk, nákupní cena a datum se převezmou, když je máš.', 'Name or card number, set and quantity are enough. Variant, condition, language, purchase price and date come over when present.'),
    ],
  },
];
const exportNote = (s) =>
  s.export === 'free'
    ? t('Export zdarma', 'Free export')
    : s.export === 'paid'
      ? t('Export v ', 'Export in ') + s.plan
      : t('Bez exportu: žádost o data nebo skener', 'No export: data request or scanner');
const sourceRow = (ic, title, sub) =>
  '<span class="row-icon">' + icon(ic, 20) + '</span><span class="row-main"><span class="row-title">' + e(title) + '</span><span class="row-sub">' + e(sub) + '</span></span>' + icon('right', 18);
const sourceList = (welcome) =>
  '<div class="list">' +
  SOURCES()
    .map((s) => anchor('v2-import', { service: s.id, welcome: welcome ? 1 : '' }, sourceRow(s.id === 'sheet' ? 'grid' : 'cards', s.name, exportNote(s)), 'row'))
    .join('') +
  anchor('v2-import', { service: 'certs', welcome: welcome ? 1 : '' }, sourceRow('award', t('Certifikáty PSA a CGC', 'PSA and CGC certificates'), t('Slaby podle čísla certifikátu', 'Slabs by certificate number')), 'row') +
  '</div>';
// One place for the file: tap to choose or drop it there; the upload starts at once (nothing is
// saved before the review that follows).
const uploadForm = () =>
  '<form data-form="v2-import" class="form-grid">' +
  '<label class="v2-drop" data-v2-drop>' +
  icon('upload', 26) +
  '<b>' +
  t('Přetáhni sem soubor, nebo klepni a vyber', 'Drop a file here, or tap to choose') +
  '</b><small class="muted">' +
  t(
    'CSV, TSV, Excel (.xlsx) i ZIP z e-mailu, klidně víc souborů najednou. Službu i sloupce poznáme sami.',
    'CSV, TSV, Excel (.xlsx) or the ZIP from the e-mail, several files at once. The app and the columns are recognised.',
  ) +
  '</small><span class="v2-drop-picked" aria-live="polite"></span>' +
  '<input type="file" name="file" aria-label="' +
  e(t('Soubor se sbírkou', 'Collection file')) +
  '" accept=".csv,.tsv,.txt,.zip,.xlsx,text/csv,text/plain,application/zip" multiple hidden></label>' +
  '<p class="form-error" role="alert"></p></form>';
const shotsForm = (ai) =>
  ai?.enabled
    ? '<form data-form="v2-import-shots" class="form-grid">' +
      field(
        t('Snímky obrazovky (AI)', 'Screenshots (AI)'),
        input('shots', 'file', 'accept="image/*" multiple required'),
        t(
          'Vyfoť obrazovku aplikace v seznamu nebo po edicích, klidně 20 snímků za sebou. AI přečte jména, čísla a edice. Každou kartu před zápisem potvrdíš, snímky se neukládají.',
          'Take screenshots of the app’s list or set pages, 20 in a row is fine. AI reads names, numbers and sets. You confirm every card before saving, screenshots are not stored.',
        ),
      ) +
      '<p class="form-error" role="alert"></p><p class="muted v2-shots-progress" aria-live="polite"></p><div><button class="btn btn-secondary">' +
      icon('image', 18) +
      '<span>' +
      t('Přečíst snímky', 'Read screenshots') +
      '</span></button></div></form>'
    : '<p class="muted">' +
      e(
        state.user?.member
          ? t('Čtení snímků obrazovky je teď nedostupné.', 'Reading screenshots is unavailable right now.')
          : t('Import ze snímků obrazovky je pro přihlášené sběratele.', 'Screenshot import is for signed-in collectors.'),
      ) +
      '</p>';
/** Detects a supported collection platform or direct Google Sheet from any pasted link. */
export function detectPlatformFromUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s);
  } catch {
    return null;
  }
  const h = u.hostname.toLowerCase().replace(/^www\./, '');
  if (h === 'docs.google.com' && u.pathname.includes('/spreadsheets')) return { id: 'sheet', direct: true, label: 'Google Tabulky' };
  const rules = [
    ['collectr', ['getcollectr.com', 'app.getcollectr.com', 'collectr.com'], 'Collectr'],
    ['tcgplayer', ['tcgplayer.com', 'store.tcgplayer.com'], 'TCGplayer'],
    ['pricecharting', ['pricecharting.com'], 'PriceCharting'],
    ['dex', ['dextcg.com', 'dex.tcg'], 'Dex'],
    ['tcgcollector', ['tcgcollector.com'], 'TCG Collector'],
    ['cardmarket', ['cardmarket.com'], 'Cardmarket'],
    ['dragonshield', ['dragonshield.com', 'poke.dragonshield.com'], 'Dragon Shield'],
    ['collx', ['collx.app', 'ludex.com', 'collections.ludex.com'], 'CollX · Ludex'],
    ['pokellector', ['pokellector.com'], 'Pokellector'],
    ['pokecardex', ['pokecardex.com'], 'Pokécardex'],
  ];
  for (const [id, hosts, label] of rules) {
    if (hosts.some((dom) => h === dom || h.endsWith('.' + dom))) return { id, direct: false, label };
  }
  return null;
}

const urlForm = (welcome = false) =>
  '<form data-form="v2-import-url" class="form-grid">' +
  (welcome ? '<input type="hidden" name="welcome" value="1">' : '') +
  field(
    welcome ? t('Vlož odkaz na sbírku', 'Paste a link to the collection') : t('Nebo vlož odkaz na sbírku', 'Or paste a link to the collection'),
    '<span class="v2-copyline">' +
      input('url', 'url', 'placeholder="https://docs.google.com/spreadsheets/d/…" inputmode="url" required aria-label="' + e(t('Odkaz na sbírku', 'Collection link')) + '"') +
      '<button class="btn btn-secondary">' +
      icon('right', 18) +
      '<span>' +
      t('Pokračovat', 'Continue') +
      '</span></button></span>',
    t('Veřejnou Google Tabulku načteme hned. U Collectr, TCG Collector, PriceCharting, Cardmarket a dalších poznáme službu a navedeme tě krok za krokem.', 'A public Google Sheet imports at once. For Collectr, TCG Collector, PriceCharting, Cardmarket and others we recognise the app and guide you step by step.'),
  ) +
  '<p class="form-error" role="alert"></p></form>';
function welcomeView() {
  return (
    pageHead({
      eyebrow: e(t('Vítej v Rarityfoliu', 'Welcome to Rarityfolio')),
      title: t('Jak chceš naplnit svou sbírku?', 'How do you want to start your collection?'),
      sub: e(
        t(
          'Vyber nejrychlejší cestu. Všechny importy uvidíš před uložením v náhledu a celý import můžeš kdykoli vrátit v Historii změn.',
          'Pick the fastest route. Every import shows a preview before saving and can be undone anytime in Change history.',
        ),
      ),
      actions: anchor('dashboard', {}, t('Přeskočit na přehled', 'Skip to dashboard'), 'btn btn-ghost'),
    }) +
    '<div class="v2-onboard-grid">' +
    '<section class="panel v2-onboard-card"><div class="panel-head"><h2>' +
    icon('external', 18) +
    t('1. Mám odkaz na sbírku', '1. Paste a link') +
    '</h2><span class="chip ok">' +
    t('Nejrychlejší', 'Fastest') +
    '</span></div>' +
    urlForm(true) +
    '</section>' +
    '<section class="panel v2-onboard-card"><div class="panel-head"><h2>' +
    icon('upload', 18) +
    t('2. Mám CSV / Excel / ZIP', '2. Upload CSV / Excel') +
    '</h2></div>' +
    uploadForm() +
    '</section>' +
    '<section class="panel v2-onboard-card"><div class="panel-head"><h2>' +
    icon('layers', 18) +
    t('3. Mám fyzické karty na stole', '3. Physical cards on table') +
    '</h2><span class="chip accent">' +
    t('Hromada do portfolia', 'Bulk photo scan') +
    '</span></div><p class="muted">' +
    e(
      t(
        'Rozlož víc karet vedle sebe na stůl a vyfoť je najednou — rozpoznáme všechny karty a jedním klikem je přidáš do vybraného alba v portfoliu.',
        'Lay multiple cards on a table and snap one photo — we detect every card at once and add them to your chosen portfolio binder.',
      ),
    ) +
    '</p><div class="v2-actions">' +
    anchor('scanner', { mode: 'lot', lotMode: 'portfolio' }, icon('layers', 18) + '<span>' + t('Vyfotit hromadu do portfolia', 'Scan a pile to portfolio') + '</span>', 'btn btn-primary') +
    anchor('scanner', {}, icon('scan', 18) + '<span>' + t('Skenovat kartu po kartě', 'Scan one by one') + '</span>', 'btn btn-secondary') +
    anchor('scanner', { mode: 'live' }, icon('eye', 18) + '<span>' + t('Live skener', 'Live view') + '</span>', 'btn btn-ghost') +
    '</div></section>' +
    '</div>' +
    '<section class="panel"><div class="panel-head"><h2>' +
    t('Podporované platformy (návod krok za krokem)', 'Supported platforms (step-by-step guides)') +
    '</h2></div>' +
    sourceList(true) +
    '</section><section class="panel"><div class="list">' +
    anchor('dashboard', {}, sourceRow('sparkles', t('Začínám od nuly — chci jen procházet katalog', 'Starting from scratch — browse the catalogue'), t('Karty si přidáš postupně nebo si nejdřív prohlédneš ceny a trh.', 'Add cards as you go or explore prices and market first.')), 'row') +
    '</div></section>'
  );
}
async function guideView(q) {
  const certs = q.service === 'certs';
  const s = certs ? { id: 'certs', name: t('Certifikáty PSA a CGC', 'PSA and CGC certificates'), export: 'none', steps: [] } : SOURCES().find((x) => x.id === q.service);
  if (!s) return welcomeView();
  const steps = s.steps.length
    ? '<ol style="margin:0;padding-left:1.25em;display:grid;gap:8px">' + s.steps.map((x) => '<li>' + e(x) + '</li>').join('') + '</ol>'
    : '';
  const intro = certs
    ? t(
        'Certifikát přidáš u karty v Gradingu: PSA ověří známku a údaje ze štítku. Hromadný převod certifikátů zatím není.',
        'Add a certificate to a card in Grading: PSA verifies the grade and label. Bulk certificate import is not available yet.',
      )
    : s.export === 'none'
      ? t(s.name + ' export sbírky nenabízí.', s.name + ' has no collection export.')
      : s.export === 'paid'
        ? t('Export je součástí ' + s.plan + '. Bez něj pomůže žádost o data níže.', 'Export is part of ' + s.plan + '. Without it, use the data request below.')
        : '';
  const ai = s.export !== 'free' && !certs ? await api('v2/import-ai').catch(() => null) : null;
  const shots = s.export !== 'free' && !certs ? '<section class="panel">' + shotsForm(ai) + '</section>' : '';
  const gdpr =
    s.export !== 'free' && !certs
      ? '<section class="panel"><div class="panel-head"><h2>' +
        t('Bez exportu', 'Without an export') +
        '</h2></div><p class="muted">' +
        e(
          t(
            'Podle čl. 20 GDPR ti služba musí do měsíce a zdarma poslat data, která jsi do ní zadal, i když export nenabízí nebo ho zpoplatňuje. Připravili jsme text žádosti. Soubor, který dostaneš, nahraj sem.',
            'Under Article 20 GDPR the service has to send you the data you entered within a month and free of charge, even if it offers no export or charges for it. We prepared the request text. Upload the file you receive here.',
          ),
        ) +
        '</p><div class="form-actions">' +
        action('v2-import-gdpr', label('note', t('Žádost o data', 'Data request')), 'btn btn-secondary', 'data-service="' + e(s.name) + '"') +
        anchor('scanner', { mode: 'lot', lotMode: 'portfolio' }, label('layers', t('Vyfotit hromadu do portfolia', 'Scan a pile to portfolio')), 'btn btn-primary') +
        anchor('scanner', {}, label('scan', t('Naskenovat karty', 'Scan cards')), 'btn btn-ghost') +
        '</div></section>'
      : '';
  const linkBanner = q.fromLink
    ? '<div class="notice">' +
      icon('info', 18) +
      '<span>' +
      e(
        s.export === 'none'
          ? t(`Poznali jsme odkaz ze služby ${s.name}. ${s.name} nepovoluje přímé stažení sbírky přes URL — nejrychlejší cesta jsou snímky obrazovky (AI) nebo vyfocení karet do portfolia níže.`, `Recognised your ${s.name} link. ${s.name} doesn’t expose a direct export URL — use AI screenshots or pile scanning below.`)
          : t(`Poznali jsme odkaz ze služby ${s.name}. ${s.name} vyžaduje export souboru z účtu — postupuj podle kroků níže a soubor rovnou nahraj:`, `Recognised your ${s.name} link. ${s.name} requires exporting from your account — follow the steps below and drop the file here:`),
      ) +
      '</span></div>'
    : '';
  return (
    pageHead({
      back: ['v2-import', q.welcome ? { welcome: 1 } : {}, t('Odkud převádíš', 'Choose a source')],
      eyebrow: e(t('Převod sbírky', 'Moving your collection')),
      title: e(s.name),
      sub: e(intro),
    }) +
    linkBanner +
    (certs
      ? '<section class="panel"><div class="form-actions">' + anchor('grades', {}, label('award', t('Otevřít Grading', 'Open Grading')), 'btn btn-primary') + '</div></section>'
      : s.export === 'none'
        ? shots + gdpr + '<section class="panel">' + uploadForm() + '</section>'
        : '<section class="panel">' + steps + '</section><section class="panel">' + uploadForm() + '</section>' + (s.id === 'sheet' ? '<section class="panel">' + urlForm() + '</section>' : '') + shots + gdpr)
  );
}
function gdprText(service) {
  return [
    'Subject: Data portability request (Article 20 GDPR)',
    '',
    'Hello,',
    '',
    `I use ${service} with the account [your username or e-mail]. Under Article 20 of the GDPR I request a copy of the personal data I have provided to you, in particular my complete card collection (all portfolios, folders and lists), in a structured, commonly used and machine-readable format such as CSV or JSON.`,
    '',
    'For each item please include the card name, set name and code, card number, printing or variant, language, condition, quantity, grade and certificate number if any, purchase price and date if recorded, and your product identifiers.',
    '',
    'Please reply within one month (Article 12(3) GDPR). The request is free of charge (Article 12(5) GDPR).',
    '',
    'Thank you,',
    '[your name]',
  ].join('\n');
}
/* ---------- Import ---------- */
export async function importView(q) {
  if (q.id) return importDetail(q);
  if (q.service) return guideView(q);
  if (q.welcome) return welcomeView();
  const list = await api('v2/imports');
  return (
    pageHead({
      title: t('Import sbírky', 'Import a collection'),
      hint: ['import', t('Nahraj export z jiné aplikace nebo vlastní tabulku. Před uložením uvidíš, co se spárovalo.', 'Upload an export from another app or your own spreadsheet. You review the matches before anything is saved.')],
      actions: '<a class="btn btn-ghost" href="/api/v2/export?format=csv" download>' + icon('download', 18) + '<span>' + t('Export CSV', 'Export CSV') + '</span></a>',
    }) +
    '<section class="panel v2-import-start">' +
    uploadForm() +
    urlForm() +
    '</section>' +
    '<section class="panel"><div class="panel-head"><h2>' +
    t('Převod z jiné aplikace', 'Moving from another app') +
    '</h2></div>' +
    sourceList(false) +
    '</section>' +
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
  tags: t('podle značky ve jméně', 'by the tag in the name'),
  finish: t('podle povrchu', 'by the finish'),
  name_in_set: t('podle jména v edici', 'by the name in the set'),
  name: t('podle jména a čísla', 'by name and number'),
  similar: t('stejně jako podobný řádek', 'like a similar row'),
  auto_guess: t('odhad', 'guess'),
  vision: t('přečteno ze snímku, potvrď', 'read from a screenshot, confirm'),
  tcgplayer: t('podle ID TCGplayeru', 'by TCGplayer ID'),
  cardmarket: t('podle ID Cardmarketu', 'by Cardmarket ID'),
  watchlist: t('jen sledovaná karta', 'watchlist only'),
  other_game: t('jiná hra', 'another game'),
  sealed: t('zapečetěný produkt', 'sealed product'),
  already_imported: t('už převedeno dříve', 'imported earlier'),
  jp: t('japonský katalog', 'Japanese catalogue'),
  jp_set: t('japonská edice nenalezena', 'Japanese set not found'),
  jp_card: t('japonská karta nenalezena', 'Japanese card not found'),
  jp_variant: t('nejasná japonská varianta', 'unclear Japanese variant'),
});
const jpText = (j) => (j ? j.name + ' · ' + j.set + ' ' + j.number + ' · ' + j.variant + ' (JP)' : '');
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
      const what = [raw.fullName || raw.name, raw.setFull || raw.set || raw.setCode, raw.number, raw.variant, raw.lang && raw.lang !== 'en' ? raw.lang.toUpperCase() : ''].filter(Boolean).join(' · ');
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
        e(
          STATUS()[r.status][0] +
            (r.reason ? ' · ' + (REASON()[r.reason] || r.reason) : '') +
            (r.printing ? ' → ' + printLabel(r.printing) : r.jp ? ' → ' + jpText(r.jp) : ''),
        ) +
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
      (v.albums
        ? field(
            t('Alba ze zdroje', 'Binders from the source'),
            select(
              'albums',
              [
                ['source', t('Každé portfolio nebo složka jako album (' + f(v.albums) + ')', 'Each portfolio or folder as a binder (' + f(v.albums) + ')')],
                ['one', t('Vše do jednoho alba', 'Everything into one binder')],
              ],
              'source',
            ),
          )
        : '') +
      '</div>' +
      (v.previous?.rows
        ? toggle(
            'include_previous',
            t('Přidat i dříve převedené', 'Add earlier imported rows too'),
            false,
            t(
              f(v.previous.rows) + ' řádků (' + f(v.previous.copies) + ' kusů) už je ve sbírce z dřívějšího importu stejné služby.',
              f(v.previous.rows) + ' rows (' + f(v.previous.copies) + ' copies) are already in your collection from an earlier import of the same app.',
            ),
          )
        : '') +
      '<p class="muted">' +
      e(
        t(
          'Zapíše se ' + f(v.counts.matched?.copies || 0) + ' kusů ze spárovaných řádků. Stav, cena, datum a jazyk se uloží ke kusům. Celý import půjde vrátit v Historii změn.',
          f(v.counts.matched?.copies || 0) + ' copies from matched rows will be added. Condition, price, date and language are kept per copy. The whole import can be undone in Change history.',
        ),
      ) +
      '</p>' +
      (v.guessable
        ? '<div class="notice">' +
          icon('sparkles', 18) +
          '<span>' +
          e(
            t(
              f(v.guessable) + ' řádků čeká na rozhodnutí. Můžu doplnit nejpravděpodobnější tisk: základní variantu nebo kartu s nejpodobnějším jménem. Odhady pak najdeš ve skupině Spárováno.',
              f(v.guessable) + ' rows need a choice. I can fill in the most likely printing: the base variant or the card with the closest name. Guesses then show under Matched.',
            ),
          ) +
          '</span>' +
          action('v2-import-auto', t('Doplnit odhadem', 'Fill in guesses'), 'btn btn-sm btn-secondary', 'data-id="' + v.id + '"') +
          '</div>'
        : '') +
      '<p class="form-error" role="alert"></p><div class="v2-form-more"><button class="btn btn-primary"' +
      (c('matched') || v.previous?.rows ? '' : ' disabled') +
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
        (v.report.jp ? ' · ' + f(v.report.jp) + ' ' + t('japonských', 'Japanese') : '') +
        (v.report.graded ? ' · ' + f(v.report.graded) + ' ' + t('certifikátů', 'certificates') : '') +
        '</p><div class="form-actions">' +
        (v.report.album ? anchor('collection', { album: v.report.album }, t('Otevřít album', 'Open binder'), 'btn btn-secondary') : '') +
        (v.report.jp ? anchor('v2-jp', {}, t('Japonské karty', 'Japanese cards'), 'btn btn-ghost') : '') +
        anchor('v2-goals', {}, t('Nastavit cíle sbírky', 'Set collection goals'), 'btn btn-ghost') +
        anchor('changes', {}, t('Historie změn', 'Change history'), 'btn btn-ghost') +
        '</div></section>'
      : '';
  return (
    pageHead({
      back: ['v2-import', {}, t('Import sbírky', 'Import a collection')],
      eyebrow: e(v.format),
      title: v.filename || t('Import CSV', 'CSV import'),
      sub: e(
        v.format === 'screenshot'
          ? t('Přečteno ze snímků obrazovky. Každou kartu potvrď nebo oprav, snímky se neukládají.', 'Read from screenshots. Confirm or fix every card, screenshots are not stored.')
          : t('Rozpoznané sloupce: ', 'Detected columns: ') + cols,
      ),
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
/** A screenshot as JPEG data URL, at most 2200 px on the longer side and below 1.5 MB. */
async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2200 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  for (const q of [0.85, 0.75, 0.6, 0.45]) {
    const url = canvas.toDataURL('image/jpeg', q);
    if (url.length < 2000000) return url;
  }
  throw new Error('too_large');
}
/* ---------- Reading files: CSV, ZIP (PriceCharting e-mails it zipped), XLSX ---------- */
async function unzip(buffer) {
  const v = new DataView(buffer),
    u8 = new Uint8Array(buffer);
  let end = -1;
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--)
    if (v.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  if (end < 0) throw new Error('bad_file');
  const entries = new Map();
  let p = v.getUint32(end + 16, true);
  for (let k = v.getUint16(end + 10, true); k > 0 && v.getUint32(p, true) === 0x02014b50; k--) {
    const method = v.getUint16(p + 10, true),
      size = v.getUint32(p + 20, true),
      nameLength = v.getUint16(p + 28, true),
      offset = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nameLength));
    p += 46 + nameLength + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    const start = offset + 30 + v.getUint16(offset + 26, true) + v.getUint16(offset + 28, true);
    const data = u8.subarray(start, start + size);
    entries.set(name, async () => {
      if (method === 0) return data;
      if (method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('bad_file');
      return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    });
  }
  return entries;
}
const csvCell = (x) => (/[",\n\r;]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x);
/** First sheet of an .xlsx as CSV text. */
async function xlsxText(entries) {
  const xml = async (name) => (entries.has(name) ? new DOMParser().parseFromString(new TextDecoder().decode(await entries.get(name)()), 'application/xml') : null);
  const shared = [...((await xml('xl/sharedStrings.xml'))?.getElementsByTagName('si') || [])].map((si) =>
    [...si.getElementsByTagName('t')].map((x) => x.textContent).join(''),
  );
  const book = await xml('xl/workbook.xml');
  const rels = await xml('xl/_rels/workbook.xml.rels');
  const rid = book?.getElementsByTagName('sheet')[0]?.getAttribute('r:id');
  const target = [...(rels?.getElementsByTagName('Relationship') || [])].find((r) => r.getAttribute('Id') === rid)?.getAttribute('Target') || 'worksheets/sheet1.xml';
  const sheet = await xml('xl/' + target.replace(/^\/?xl\//, '').replace(/^\//, ''));
  if (!sheet) throw new Error('bad_file');
  const col = (ref) => [...ref.replace(/\d+/g, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  return [...sheet.getElementsByTagName('row')]
    .map((row) => {
      const cells = [];
      for (const c of row.getElementsByTagName('c')) {
        const type = c.getAttribute('t');
        const raw = c.getElementsByTagName('v')[0]?.textContent ?? '';
        const value = type === 's' ? shared[Number(raw)] ?? '' : type === 'inlineStr' ? c.getElementsByTagName('t')[0]?.textContent ?? '' : raw;
        cells[col(c.getAttribute('r') || 'A')] = value;
      }
      return [...cells].map((x) => csvCell(String(x ?? ''))).join(',');
    })
    .join('\n');
}
/** Every table in the picked files as { name, text }. */
async function readTables(files) {
  const out = [];
  for (const file of files) {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.zip') || lower.endsWith('.xlsx')) {
      const entries = await unzip(await file.arrayBuffer());
      if (lower.endsWith('.xlsx')) out.push({ name: file.name, text: await xlsxText(entries) });
      else
        for (const [name, read] of entries)
          if (/\.(csv|tsv|txt)$/i.test(name) && !name.startsWith('__MACOSX')) out.push({ name: name.split('/').pop(), text: new TextDecoder().decode(await read()) });
          else if (/\.xlsx$/i.test(name)) out.push({ name: name.split('/').pop(), text: await xlsxText(await unzip((await read()).slice().buffer)) });
    } else out.push({ name: file.name, text: await file.text() });
  }
  return out.filter((x) => x.text.trim());
}
const headerOf = (text) => {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  return /^sep=.\s*$/i.test(lines[0]) ? lines[0] + '\n' + lines[1] : lines[0];
};
/** Uploads every table; tables with the same header go into one import, one binder per file. */
async function uploadAll(files) {
  const tables = await readTables(files);
  if (!tables.length) throw new Error('empty_csv');
  const groups = new Map();
  for (const tbl of tables) {
    const h = headerOf(tbl.text);
    if (!groups.has(h)) groups.set(h, []);
    groups.get(h).push(tbl);
  }
  const ids = [];
  for (const list of groups.values()) {
    let id = null;
    for (const tbl of list) id = await upload(tbl, id, list.length > 1 ? tbl.name.replace(/\.[^.]+$/, '') : undefined);
    ids.push(id);
  }
  return ids;
}
async function upload(tbl, id = null, fileAlbum = undefined) {
  const text = tbl.text;
  if (text.length > 30000000) throw new Error('too_large');
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  let header = lines.shift();
  // Excel's "sep=," hint line (Dragon Shield) travels with the header in every chunk.
  if (/^sep=.\s*$/i.test(header) && lines.length) header += '\n' + lines.shift();
  // ~1.5 MB per request keeps the JSON body far below the server limit.
  let chunk = [],
    size = 0;
  const send = async () => {
    if (!chunk.length) return;
    const v = await api('v2/import', { id: id || undefined, filename: tbl.name, fileAlbum, text: header + '\n' + chunk.join('\n') });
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
  'v2-import-gdpr': (btn) =>
    modal(
      '<p class="muted">' +
        e(
          t(
            'Pošli žádost z e-mailu, který máš u služby, na kontakt pro ochranu osobních údajů uvedený v jejích zásadách ochrany soukromí. Platí pro služby v EU i pro ty, které se obracejí na uživatele v EU. Doplň údaje v hranatých závorkách.',
            'Send the request from the e-mail address of your account to the privacy contact in the service’s privacy policy. This applies to services in the EU and to those that serve users in the EU. Fill in the parts in square brackets.',
          ),
        ) +
        '</p><textarea class="input" id="v2-gdpr-text" rows="14" readonly>' +
        e(gdprText(btn.dataset.service || 'your service')) +
        '</textarea><div class="form-actions">' +
        action('v2-copy-gdpr', label('check', t('Zkopírovat text', 'Copy text')), 'btn btn-primary') +
        '</div>',
      { title: t('Žádost o přenos dat', 'Data portability request'), wide: true },
    ),
  'v2-copy-gdpr': async () => {
    const text = document.getElementById('v2-gdpr-text')?.value || '';
    try {
      await navigator.clipboard.writeText(text);
      toast(t('Zkopírováno', 'Copied'));
    } catch {
      document.getElementById('v2-gdpr-text')?.select();
      toast(t('Označeno, zkopíruj ho ručně', 'Selected, copy it by hand'));
    }
  },
  'v2-import-auto': async (btn, app) => {
    const r = await api('v2/import-auto', { id: Number(btn.dataset.id) });
    toast(t('Doplněno odhadem: ' + f(r.resolved) + (r.left ? ', bez návrhu zůstává ' + f(r.left) : ''), 'Guessed: ' + f(r.resolved) + (r.left ? ', ' + f(r.left) + ' left without a suggestion' : '')));
    await app.refresh();
  },
  'v2-import-cancel': async (btn, app) => {
    if (!(await app.ask(t('Zrušit tento import? Do sbírky se nic nezapíše.', 'Cancel this import? Nothing is added.'), t('Zrušit import', 'Cancel import'), true))) return;
    await api('v2/import-cancel', { id: Number(btn.dataset.id) });
    go('v2-import', {});
  },
  'v2-goal-quick': async (btn) => {
    try {
      const { id } = await api('v2/goal', { set: btn.dataset.set, mode: 'cards', name: btn.dataset.name });
      toast(t('Cíl vytvořen', 'Goal created'));
      go('v2-goal', { id });
    } catch (err) {
      toast(say(err), { tone: 'error' });
    }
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
      const picked = [...(form.querySelector('input[type="file"]')?.files || [])];
      if (!picked.length || !picked.some((x) => x.size)) throw new Error('empty_csv');
      const ids = await uploadAll(picked);
      if (ids.length > 1) toast(t('Vytvořeno ' + f(ids.length) + ' importů', f(ids.length) + ' imports created'));
      go('v2-import', ids.length === 1 ? { id: ids[0] } : {});
    } catch (err) {
      fail(form, err);
    }
  },
  'v2-import-shots': async (b, form) => {
    const files = [...(form.querySelector('input[type="file"]')?.files || [])].filter((x) => x.type.startsWith('image/'));
    const say = form.querySelector('.v2-shots-progress');
    try {
      if (!files.length) throw new Error('empty_csv');
      let id = null,
        added = 0;
      for (const [i, file] of files.entries()) {
        if (say) say.textContent = t('Čtu snímek ' + (i + 1) + ' z ' + files.length + '…', 'Reading screenshot ' + (i + 1) + ' of ' + files.length + '…');
        const r = await api('v2/import-screenshot', { id: id || undefined, image: await shrink(file), filename: t('Snímky obrazovky', 'Screenshots') });
        id = r.id || id;
        added += r.added || 0;
      }
      toast(t('Přečteno ' + f(added) + ' karet', f(added) + ' cards read'));
      go('v2-import', { id });
    } catch (err) {
      if (say) say.textContent = '';
      fail(form, err);
    }
  },
  'v2-import-url': async (b, form) => {
    try {
      const detected = detectPlatformFromUrl(b.url);
      if (detected && !detected.direct) {
        toast(t(`Poznána platforma ${detected.label} — otevírám postup krok za krokem`, `Recognised ${detected.label} — opening step-by-step guide`));
        go('v2-import', { service: detected.id, welcome: b.welcome ? 1 : undefined, fromLink: 1 });
        return;
      }
      const v = await api('v2/import-url', { url: b.url });
      go('v2-import', { id: v.id });
    } catch (err) {
      fail(form, err);
    }
  },
  'v2-import-commit': async (b, form, app) => {
    try {
      const r = await api('v2/import-commit', {
        id: Number(b.id),
        album: b.album ? Number(b.album) : undefined,
        currency: b.currency,
        albums: b.albums === 'source' ? 'source' : undefined,
        include_previous: form.querySelector('[name="include_previous"]')?.checked || undefined,
      });
      state.opts = await api('options');
      toast(
        t('Zapsáno ', 'Added ') +
          f(r.copies + (r.jp || 0)) +
          t(' kusů', ' copies') +
          (r.already ? t(' · ' + f(r.already) + ' už přidal jiný import téhož zdroje', ' · ' + f(r.already) + ' already added by another import of the same source') : ''),
      );
      await app.refresh();
    } catch (err) {
      fail(form, err);
    }
  },
};
/* A file dropped on the upload area lands in its input, as if it had been chosen. */
const dropArea = (ev) => ev.target.closest?.('[data-v2-drop]');
document.addEventListener('dragover', (ev) => {
  const area = dropArea(ev);
  if (!area) return;
  ev.preventDefault();
  area.classList.add('is-over');
});
document.addEventListener('dragleave', (ev) => dropArea(ev)?.classList.remove('is-over'));
document.addEventListener('drop', (ev) => {
  const area = dropArea(ev);
  if (!area) return;
  ev.preventDefault();
  area.classList.remove('is-over');
  const input = area.querySelector('input[type="file"]');
  if (!ev.dataTransfer?.files?.length) return;
  input.files = ev.dataTransfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
});
export function collectChange(el, app) {
  // The upload area needs no button: a chosen file goes straight to matching.
  if (el.matches?.('form[data-form="v2-import"] input[type="file"]')) {
    const out = el.closest('[data-v2-drop]')?.querySelector('.v2-drop-picked');
    if (out) out.textContent = [...el.files].map((x) => x.name).join(', ');
    if (el.files.length) el.form.requestSubmit();
    return true;
  }
  const form = el.closest('form[data-form="v2-goal"]');
  if (form && (el.name === 'set' || el.name === 'mode')) {
    refreshVariants(form).catch(() => {});
    return true;
  }
  if (el.name === 'import-fix' && el.value) {
    api('v2/import-resolve', { id: Number(app.route().q.id), n: Number(el.dataset.n), printing: el.value })
      .then((r) => {
        if (r.similar) toast(t('Stejně vyřešeno i ' + f(r.similar) + ' podobných řádků', f(r.similar) + ' similar rows settled the same way'));
        return app.refresh();
      })
      .catch((err) => toast(say(err), { tone: 'error' }));
    return true;
  }
  return false;
}
