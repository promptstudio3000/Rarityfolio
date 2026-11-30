// Market safety (App Store guideline 1.2): the ⋯ menu to report or block a collector and their
// content, the list of blocked collectors and the admin moderation queue. Server:
// server/v2/safety.mjs. Modules that show other people's content import safetyMenu() and
// re-export safetyActions/safetyForms so v2.js wires them when that module loads.
import { state, t, e, f, icon, api, action, anchor, pageHead, empty, toast, modal, close, segmented, date, message, toggle } from './ui.js';

const REASONS = () => [
  ['spam', t('Spam nebo reklama', 'Spam or advertising')],
  ['scam', t('Podvod nebo pokus o platbu mimo aplikaci', 'Scam or payment outside the app')],
  ['fake', t('Padělek nebo zavádějící nabídka', 'Counterfeit or misleading offer')],
  ['offensive', t('Urážlivé, nenávistné nebo obtěžující', 'Offensive, hateful or harassing')],
  ['sexual', t('Sexuální nebo nevhodný obsah', 'Sexual or inappropriate content')],
  ['other', t('Něco jiného', 'Something else')],
];
const KIND = () => ({
  user: t('profil', 'profile'),
  offer: t('nabídku', 'offer'),
  lot: t('balík', 'lot'),
  review: t('hodnocení', 'review'),
  trade: t('návrh výměny', 'trade proposal'),
  forum_thread: t('vlákno ve fóru', 'forum thread'),
  forum_post: t('příspěvek ve fóru', 'forum post'),
  showcase: t('výlohu sbírky', 'collection showcase'),
  message: t('zprávu', 'message'),
});
const KIND_TITLE = () => ({
  user: t('Profil', 'Profile'),
  offer: t('Nabídka', 'Offer'),
  lot: t('Balík', 'Lot'),
  review: t('Hodnocení', 'Review'),
  trade: t('Návrh výměny', 'Trade proposal'),
  forum_thread: t('Vlákno ve fóru', 'Forum thread'),
  forum_post: t('Příspěvek ve fóru', 'Forum post'),
  showcase: t('Výloha sbírky', 'Collection showcase'),
  message: t('Zpráva', 'Message'),
});
const errors = {
  blocked: ['S tímto sběratelem teď nemůžeš obchodovat.', 'You cannot trade with this collector.'],
  account_suspended: ['Tvůj účet je v Marketu pozastavený. Napiš nám, pokud jde o omyl.', 'Your account is suspended from the Market. Contact us if this is a mistake.'],
  too_many_reports: ['Dnes jsi poslal hodně nahlášení. Zkus to zítra.', 'You sent many reports today. Try again tomorrow.'],
  not_found: ['Obsah už neexistuje.', 'This content no longer exists.'],
};
export const safetyError = (err) => (errors[err?.message] ? t(...errors[err.message]) : message(err));
const data = (o) =>
  Object.entries(o)
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => 'data-' + k + '="' + e(String(v)) + '"')
    .join(' ');

/**
 * ⋯ button that opens Report / Block for a collector's content. kind: user|offer|lot|review|trade,
 * ref: printing id (offer), slug (lot), "trade:author" (review) or trade id (trade).
 * Nothing for guests, own content or the demo account.
 */
export function safetyMenu({ user, handle, kind = 'user', ref = '', cls = 'icon-btn ghost' }) {
  if (!state.user?.member || !handle || handle === 'demo-trader') return '';
  if (String(handle).toLowerCase() === String(state.user.handle || '').toLowerCase()) return '';
  const name = t('Možnosti: nahlásit nebo zablokovat', 'Options: report or block');
  return action('safety-menu', icon('dots', 18), cls + ' safety-more', 'aria-label="' + e(name) + '" title="' + e(name) + '" aria-haspopup="dialog" ' + data({ user, handle, kind, ref }));
}

function menuSheet(d) {
  const row = (a, ic, title, sub, attrs = d) =>
    action(a, '<span class="row-icon">' + icon(ic, 18) + '</span><span class="row-main"><span class="row-title">' + title + '</span><span class="row-sub">' + sub + '</span></span>', 'row', data(attrs));
  return (
    '<div class="list safety-sheet">' +
    (d.kind !== 'user'
      ? row('safety-report-open', 'info', e(t('Nahlásit ', 'Report ') + KIND()[d.kind]), e(t('Pošleme to ke kontrole moderátorovi.', 'A moderator will review it.')))
      : '') +
    row('safety-report-open', 'user', e(t('Nahlásit @', 'Report @') + d.handle), e(t('Profil, přezdívka nebo chování', 'Profile, handle or behaviour')), { ...d, kind: 'user', ref: '' }) +
    row('safety-block', 'eyeoff', e(t('Zablokovat @', 'Block @') + d.handle), e(t('Neuvidíte své nabídky, profily ani návrhy výměn.', 'You will not see each other’s offers, profiles or trade proposals.'))) +
    '</div>'
  );
}

function reportSheet(d) {
  return (
    '<form data-form="safety-report" class="form-grid">' +
    ['user', 'handle', 'kind', 'ref', 'guest'].map((k) => '<input type="hidden" name="' + k + '" value="' + e(d[k] || '') + '">').join('') +
    '<fieldset class="field"><legend class="field-label">' +
    e(t('Co je špatně?', 'What is wrong?')) +
    '</legend><div class="choice-group safety-reasons">' +
    REASONS()
      .map(([v, l], i) => '<label class="choice"><input type="radio" name="reason" value="' + v + '"' + (i ? '' : ' required') + '><span>' + e(l) + '</span></label>')
      .join('') +
    '</div></fieldset><label class="field"><span class="field-label">' +
    e(t('Podrobnosti (nepovinné)', 'Details (optional)')) +
    '</span><textarea class="input" name="note" maxlength="500" rows="3"></textarea></label>' +
    // A showcase does not name its owner: the same choices, without the handle.
    (d.guest
      ? toggle('close', t('Zároveň uzavřít konverzaci', 'Also close the conversation'), false, t('Host bez účtu nemá co zablokovat. Uzavřená konverzace už žádné zprávy nepřijme.', 'A guest has no account to block. A closed conversation takes no more messages.'))
      : toggle('block', d.handle ? t('Zároveň zablokovat @', 'Also block @') + d.handle : t('Zároveň zablokovat majitele', 'Also block the owner'), false, t('Neuvidíte své nabídky, profily ani návrhy výměn.', 'You will not see each other’s offers, profiles or trade proposals.'))) +
    '<p class="fineprint">' +
    e(d.guest
      ? t('Nahlášení vidí jen moderátor. Kontrolujeme do 24 hodin.', 'Only moderators see reports. We review within 24 hours.')
      : d.handle
      ? t('Nahlášení vidí jen moderátor, @' + d.handle + ' se nedozví, kdo ho poslal. Kontrolujeme do 24 hodin.', 'Only moderators see reports; @' + d.handle + ' will not learn who sent it. We review within 24 hours.')
      : t('Nahlášení vidí jen moderátor, majitel se nedozví, kdo ho poslal. Kontrolujeme do 24 hodin.', 'Only moderators see reports; the owner will not learn who sent it. We review within 24 hours.')) +
    '</p><p class="form-error" role="alert"></p><div class="sheet-foot"><button class="btn btn-primary btn-lg">' +
    e(t('Odeslat nahlášení', 'Send report')) +
    '</button></div></form>'
  );
}

async function block(d, app) {
  if (!(await app.ask(t('Zablokovat @' + d.handle + '? Neuvidíte své nabídky ani profily a otevřené návrhy mezi vámi se zruší.', 'Block @' + d.handle + '? You will not see each other’s offers or profiles, and open proposals between you are cancelled.'), t('Zablokovat', 'Block'), true)))
    return;
  await api('v2/block', d.user ? { user: Number(d.user) } : { handle: d.handle });
  close();
  toast(t('@' + d.handle + ' je zablokovaný', '@' + d.handle + ' is blocked'));
  await app.render(true);
}

export const safetyActions = {
  'safety-menu': (btn) => modal(menuSheet({ ...btn.dataset }), { title: '@' + btn.dataset.handle }),
  'safety-report-open': (btn) => {
    const d = { ...btn.dataset };
    modal(reportSheet(d), { title: t('Nahlásit ', 'Report ') + (d.kind === 'user' ? '@' + d.handle : KIND()[d.kind]) });
  },
  'safety-block': (btn, app) =>
    block({ ...btn.dataset }, app).catch((err) => toast(safetyError(err), { tone: 'error' })),
  'safety-unblock': async (btn, app) => {
    await api('v2/unblock', { user: Number(btn.dataset.user) });
    toast(t('@' + btn.dataset.handle + ' je odblokovaný', '@' + btn.dataset.handle + ' is unblocked'));
    await app.render(true);
  },
  'moderate': async (btn, app) => {
    const act = btn.dataset.act;
    const ask = {
      remove: t('Odstranit nahlášený obsah? Všechna otevřená nahlášení k němu se uzavřou.', 'Remove the reported content? All open reports about it are closed.'),
      suspend: t('Pozastavit uživatele @' + btn.dataset.handle + '? Zmizí z Marketu a jeho čekající návrhy se zruší.', 'Suspend @' + btn.dataset.handle + '? They disappear from the Market and their pending proposals are cancelled.'),
      unsuspend: t('Zrušit pozastavení @' + btn.dataset.handle + '?', 'Lift the suspension of @' + btn.dataset.handle + '?'),
    }[act];
    if (ask && !(await app.ask(ask, t('Potvrdit', 'Confirm'), act !== 'unsuspend'))) return;
    const r = await api('v2/moderation', { id: Number(btn.dataset.id) || undefined, user: Number(btn.dataset.user) || undefined, action: act, remove: act === 'suspend' || undefined });
    toast(
      act === 'dismiss'
        ? t('Nahlášení zamítnuto', 'Report dismissed')
        : act === 'unsuspend'
          ? t('Pozastavení zrušeno', 'Suspension lifted')
          : (r.removed ? t('Obsah odstraněn', 'Content removed') : t('Obsah už neexistoval', 'Content was already gone')) + (r.suspended ? ' · ' + t('uživatel pozastaven', 'user suspended') : ''),
    );
    await app.render(true);
  },
};
export const safetyForms = {
  'safety-report': async (b, form, app) => {
    try {
      const r = await api('v2/report', {
        kind: b.kind,
        ...(b.user ? { user: Number(b.user) } : { handle: b.handle }),
        ref: b.ref || undefined,
        reason: b.reason,
        note: b.note || undefined,
        block: !!b.block,
        close: !!b.close,
      });
      close();
      toast(r.duplicate ? t('Tohle už jsi nahlásil, moderátor to má ve frontě.', 'You already reported this; it is in the queue.') : t('Díky, nahlášení jsme přijali.', 'Thanks, we received your report.'));
      if ((r.blocked && b.block) || (r.closed && b.close)) await app.render(true);
    } catch (err) {
      const out = form.querySelector('.form-error');
      if (out) out.textContent = safetyError(err);
      else throw err;
    }
  },
};

/** Replaces a blocked collector's page for the person who blocked them. */
export const blockedNotice = (p) =>
  '<section class="panel">' +
  empty(
    t('@' + p.handle + ' je zablokovaný', '@' + p.handle + ' is blocked'),
    t('Nevidíte své nabídky, profily ani návrhy výměn.', 'You do not see each other’s offers, profiles or trade proposals.'),
    action('safety-unblock', t('Odblokovat', 'Unblock'), 'btn btn-secondary', data({ user: p.id, handle: p.handle })),
    'eyeoff',
  ) +
  '</section>';

/* ---------- Blocked collectors (Profile → Blocked) ---------- */
export async function blockedView() {
  if (!state.user?.member) return empty(t('Jen pro sběratele s účtem', 'For collectors with an account'), '', '', 'lock');
  const rows = await api('v2/blocks');
  return (
    pageHead({
      title: t('Blokovaní sběratelé', 'Blocked collectors'),
      sub: e(t('Nevidíte své nabídky, profily ani návrhy výměn.', 'You do not see each other’s offers, profiles or trade proposals.')),
      back: ['profile', {}, t('Profil', 'Profile')],
    }) +
    '<section class="panel">' +
    (rows.length
      ? '<div class="list">' +
        rows
          .map(
            (r) =>
              '<div class="row"><span class="row-main"><span class="row-title">@' +
              e(r.handle) +
              '</span><span class="row-sub">' +
              e(t('Zablokováno ', 'Blocked ') + date(String(r.created).slice(0, 10))) +
              '</span></span><span class="row-end">' +
              action('safety-unblock', t('Odblokovat', 'Unblock'), 'btn btn-sm btn-secondary', data({ user: r.id, handle: r.handle })) +
              '</span></div>',
          )
          .join('') +
        '</div>'
      : empty(t('Nikoho neblokuješ', 'You have not blocked anyone'), t('Sběratele zablokuješ v jeho profilu nebo u nabídky přes ⋯.', 'Block a collector from their profile or an offer via ⋯.'), '', 'users')) +
    '</section>'
  );
}

/* ---------- Moderation queue (admins) ---------- */
const STATES = () => [
  ['open', t('K vyřízení', 'Open')],
  ['removed', t('Odstraněno', 'Removed')],
  ['suspended', t('Pozastaveno', 'Suspended')],
  ['dismissed', t('Zamítnuto', 'Dismissed')],
];
function snapshot(r) {
  const s = r.snapshot || {};
  const lines = [s.card, s.title, s.body, s.bio, s.note, s.comment].filter(Boolean);
  if (s.rating) lines.unshift('★'.repeat(s.rating));
  return lines.length ? '<blockquote class="mod-snap">' + lines.map((x) => e(x)).join('<br>') + '</blockquote>' : '';
}
function reportCard(r) {
  const reason = Object.fromEntries(REASONS())[r.reason] || r.reason;
  const open = r.state === 'open';
  const btn = (act, text, cls) => action('moderate', text, 'btn btn-sm ' + cls, data({ id: r.id, act, handle: r.subject.handle }));
  return (
    '<article class="panel mod-report"><div class="panel-head"><h2>' +
    e(KIND_TITLE()[r.kind] || r.kind) +
    '</h2>' +
    anchor('collector', { handle: r.subject.handle }, '@' + e(r.subject.handle), 'btn btn-sm btn-ghost') +
    '</div><div class="v2-tags mod-tags"><span class="chip warn">' +
    e(reason) +
    '</span>' +
    (r.subject.open > 1 ? '<span class="chip">' + f(r.subject.open) + ' ' + e(t('otevřených k @', 'open about @') + r.subject.handle) + '</span>' : '') +
    (r.subject.suspended ? '<span class="chip">' + e(t('pozastaven', 'suspended')) + '</span>' : '') +
    '</div>' +
    snapshot(r) +
    (r.note ? '<p><b>' + e(t('Poznámka: ', 'Note: ')) + '</b>' + e(r.note) + '</p>' : '') +
    '<p class="fineprint">' +
    e(t('Nahlásil @', 'Reported by @') + r.reporter.handle + ' · ' + date(String(r.created).slice(0, 10))) +
    (r.resolved ? e(' · ' + t('vyřídil @', 'resolved by @') + (r.resolver || '?') + ' ' + date(String(r.resolved).slice(0, 10))) : '') +
    '</p>' +
    (open
      ? '<div class="mod-actions">' +
        btn('remove', t('Odstranit obsah', 'Remove content'), 'btn-primary') +
        (r.subject.suspended ? '' : btn('suspend', t('Pozastavit uživatele', 'Suspend user'), 'btn-danger')) +
        btn('dismiss', t('Zamítnout', 'Dismiss'), 'btn-ghost') +
        '</div>'
      : '') +
    '</article>'
  );
}
export async function moderationView(q) {
  if (!state.user?.admin) return empty(t('Jen pro moderátory', 'Moderators only'), '', '', 'lock');
  const d = await api('v2/moderation?state=' + encodeURIComponent(q.state || 'open'));
  const tabs = segmented(
    STATES().map(([id, l]) => ['v2-moderation', id === 'open' ? {} : { state: id }, l, d.state === id, d.counts[id] || 0]),
    t('Stav nahlášení', 'Report state'),
  );
  const suspendedPanel = d.suspended.length
    ? '<section class="panel"><div class="panel-head"><h2>' +
      icon('lock', 18) +
      e(t('Pozastavení uživatelé', 'Suspended users')) +
      '</h2></div><div class="list">' +
      d.suspended
        .map(
          (s) =>
            '<div class="row"><span class="row-main"><span class="row-title">' +
            anchor('collector', { handle: s.handle }, '@' + e(s.handle)) +
            '</span><span class="row-sub">' +
            e([s.reason, date(String(s.created).slice(0, 10))].filter(Boolean).join(' · ')) +
            '</span></span><span class="row-end">' +
            action('moderate', t('Zrušit', 'Lift'), 'btn btn-sm btn-secondary', data({ act: 'unsuspend', user: s.id, handle: s.handle })) +
            '</span></div>',
        )
        .join('') +
      '</div></section>'
    : '';
  return (
    pageHead({
      title: t('Moderace Marketu', 'Market moderation'),
      sub: e(t('Nahlášené profily, nabídky, balíky, hodnocení a návrhy. Vyřiď do 24 hodin.', 'Reported profiles, offers, lots, reviews and proposals. Handle within 24 hours.')),
    }) +
    '<div class="v2-filters">' +
    tabs +
    '</div>' +
    (d.reports.length
      ? d.reports.map(reportCard).join('')
      : '<section class="panel">' + empty(d.state === 'open' ? t('Fronta je prázdná', 'The queue is empty') : t('Nic tu není', 'Nothing here'), '', '', 'check') + '</section>') +
    (d.state === 'open' ? suspendedPanel : '')
  );
}
