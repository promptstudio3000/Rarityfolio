// Zprávy (server/messages.mjs): a plain messenger between users, started from a showcase or
// between two collectors from the Market.
// #messages lists the conversations (Profile → Zprávy), #message?id= shows one with a reply box,
// #message-new?t=<showcase token> writes to a showcase's owner, #message-new?to=<handle> to a
// collector (about=<card> starts the text). Text only: nothing is linked.
import { pushOffer } from './v2-calendar.js';
import { state, t, e, api, href, anchor, action, icon, pageHead, empty, date, toast, message } from './ui.js';

const ERRORS = {
  conversation_closed: ['Konverzace je uzavřená.', 'This conversation is closed.'],
  blocked: ['Této osobě teď nemůžeš psát.', 'You cannot write to this person.'],
  too_many_messages: ['Poslal jsi hodně zpráv. Zkus to za chvíli.', 'You sent many messages. Try again a bit later.'],
  owner_busy: ['Majitel sbírky dnes dostal hodně zpráv od návštěvníků bez účtu. Přihlas se, nebo to zkus zítra.', 'The collection owner got many messages from visitors without an account today. Sign in or try again tomorrow.'],
  member_required: ['Pro psaní sběratelům si založ účet.', 'Create an account to write to collectors.'],
  collector_not_found: ['Tomuhle sběrateli napsat nejde. Možná má soukromý profil.', 'You cannot write to this collector. Their profile may be private.'],
  message_empty: ['Napiš zprávu.', 'Write a message.'],
};
const errorText = (err) => (ERRORS[err?.message] ? t(...ERRORS[err.message]) : message(err));
const fail = (form, err) => {
  const out = form.querySelector('.form-error');
  if (out) out.textContent = errorText(err);
  else throw err;
};
/** Today only the time, otherwise the day (the list) or the day and the time (a conversation). */
const when = (iso, full = false) => {
  if (!iso) return '';
  const at = iso.replace(' ', 'T') + (iso.endsWith('Z') ? '' : 'Z');
  const d = new Date(at);
  const time = new Intl.DateTimeFormat(state.lang, { hour: 'numeric', minute: '2-digit' }).format(d);
  return d.toDateString() === new Date().toDateString() ? time : full ? date(at) + ' ' + time : date(at);
};
const who = (w) => (w.owner ? w.label + ' · ' + t('majitel sbírky', 'collection owner') : w.label);
/** "Napsat" at an offer, a profile or a trade; nothing for the demo collector, who does not read. */
export const writeButton = (handle, about = '', cls = 'btn btn-sm btn-secondary') =>
  !handle || handle === 'demo-trader' || String(handle).toLowerCase() === String(state.user?.handle || '').toLowerCase()
    ? ''
    : anchor(state.user?.member ? 'message-new' : 'register', { next: state.user?.member ? undefined : 'message', to: handle, about: about || undefined }, icon('chat', 16) + '<span>' + t('Napsat', 'Message') + '</span>', cls);
const text = (s) => e(s).replace(/\n/g, '<br>');

/** #messages */
export async function messagesView(q = {}) {
  const r = await api('v2/messages?page=' + encodeURIComponent(q.page || 1));
  const row = (x) =>
    anchor('message', { id: x.id },
      '<span class="row-icon">' + icon(x.with.external ? 'user' : 'chat', 18) + '</span><span class="row-main"><span class="row-title">' + (x.unread ? '<b class="msg-dot" aria-label="' + e(t('Nepřečteno', 'Unread')) + '"></b>' : '') + e(who(x.with)) + '</span>' +
      '<span class="row-sub">' + (x.role === 'owner' && x.collection ? e(x.collection) + ' · ' : '') + (x.last ? (x.last.mine ? t('Ty: ', 'You: ') : '') + e(x.last.text || t('Zpráva odstraněna', 'Message removed')) : '') + '</span></span>' +
      '<span class="row-end muted">' + when(x.last_at) + (x.closed ? ' ' + icon('lock', 14) : '') + '</span>', 'row' + (x.unread ? ' is-unread' : ''));
  return (
    pageHead({ title: t('Zprávy', 'Messages'), back: ['profile', {}, t('Profil', 'Profile')] }) +
    (r.threads.length
      ? '<section class="panel"><div class="list">' + r.threads.map(row).join('') + '</div></section>'
      : empty(t('Zatím žádné zprávy', 'No messages yet'), t('Tlačítko Napsat najdeš u nabídek v Marketu, na profilu sběratele i ve výloze. Odpovědi přijdou sem.', 'Use the Message button at offers in the Market, on a collector’s profile or in a showcase. Replies arrive here.'), anchor('trade', {}, t('Otevřít Market', 'Open the Market'), 'btn btn-primary'), 'chat')) +
    (r.page > 1 ? anchor('messages', {...q,page:r.page-1}, t('Novější', 'Newer'), 'btn btn-ghost') : '') +
    (r.more ? anchor('messages', {...q,page:r.page+1}, t('Starší', 'Older'), 'btn btn-ghost') : '') +
    '<p class="fineprint msg-safe">' + e(t('Neposílej hesla ani čísla karet. Nevhodnou zprávu nahlas.', 'Never send passwords or card numbers. Report anything inappropriate.')) + '</p>'
  );
}

/** #message?id= */
export async function messageView(q) {
  let r;
  try {
    r = await api('v2/messages/thread?id=' + encodeURIComponent(q.id));
  } catch (error) {
    if (error.status !== 404) throw error;
    return empty(t('Konverzace není dostupná', 'This conversation is not available'), '', anchor('messages', {}, t('Zprávy', 'Messages'), 'btn btn-primary'), 'chat');
  }
  // The owner sees a member visitor's handle; a guest has no account, so the form offers to close
  // the conversation instead of a block. A visitor sees only the showcase, never the owner's handle.
  const reportWho =
    r.role === 'owner' || r.with.market ? (r.with.member ? ' data-handle="' + e(String(r.with.label).replace(/^@/, '')) + '"' : ' data-guest="1"') : '';
  const report = (m) =>
    state.user?.member && !m.mine && !m.removed
      ? action('safety-report-open', icon('info', 14), 'icon-btn sm ghost', 'data-kind="message" data-ref="' + m.id + '"' + reportWho + ' aria-label="' + e(t('Nahlásit zprávu', 'Report message')) + '"')
      : '';
  const bubble = (m) =>
    '<div class="msg' + (m.mine ? ' is-mine' : '') + '"><div class="msg-bubble">' +
    (m.removed ? '<i class="muted">' + t('Zprávu odstranil moderátor.', 'A moderator removed this message.') + '</i>' : text(m.text)) +
    '</div><div class="msg-meta">' + when(m.created, true) + report(m) + '</div></div>';
  const handle = r.with.market ? String(r.with.label).replace(/^@/, '') : '';
  return (
    pageHead({ title: who(r.with), actions:
      (handle ? anchor('collector', { handle }, t('Profil', 'Profile'), 'btn btn-sm btn-secondary') : '') +
      (r.closed ? '' : action('msg-close', icon('lock', 18), 'icon-btn outlined sm', 'data-thread="' + r.id + '" title="' + e(t('Uzavřít konverzaci', 'Close conversation')) + '" aria-label="' + e(t('Uzavřít konverzaci', 'Close conversation')) + '"')), sub: r.role === 'owner' && r.collection ? e(t('Výloha', 'Showcase') + ': ' + r.collection) : '', back: ['messages', {}, t('Zprávy', 'Messages')] }) +
    (r.role === 'owner' && r.with.external ? '<p class="fineprint msg-note">' + icon('info', 14) + ' ' + t('Píše host bez účtu. Neznáme jeho jméno ani kontakt; odpověď uvidí jen ve stejném prohlížeči.', 'A guest without an account is writing. We do not know their name or contact; they see your reply only in the same browser.') + '</p>' : '') +
    (await pushOffer()) +
    '<section class="msg-list">' + r.messages.map(bubble).join('') + '</section>' +
    (r.closed
      ? '<p class="muted msg-closed">' + icon('lock', 14) + ' ' + (r.closed_by_me ? t('Konverzaci jsi uzavřel. Další zprávy nepřijdou.', 'You closed this conversation. No more messages will arrive.') : t('Konverzace je uzavřená.', 'This conversation is closed.')) + '</p>'
      : '<form class="msg-compose" data-form="msg-send"><input type="hidden" name="thread" value="' + r.id + '">' +
        '<textarea class="input" name="body" rows="1" maxlength="2000" required placeholder="' + e(t('Odpověď', 'Reply')) + '" aria-label="' + e(t('Odpověď', 'Reply')) + '"></textarea>' +
        '<button class="btn btn-primary" type="submit" aria-label="' + e(t('Odeslat', 'Send')) + '" title="' + e(t('Odeslat', 'Send')) + '">' + icon('send', 20) + '</button>' +
        '<p class="form-error" role="alert"></p></form>')
  );
}

/** #message-new?to=<handle> */
async function writeToCollector(q) {
  if (!state.user?.member)
    return empty(t('Pro psaní sběratelům si založ účet', 'Create an account to write to collectors'), '', anchor('register', { next: 'message', to: q.to, about: q.about }, t('Založit účet', 'Create account'), 'btn btn-primary'), 'chat');
  let d;
  try {
    d = await api('v2/messages/with?handle=' + encodeURIComponent(q.to));
  } catch (error) {
    if (![403, 404, 400].includes(error.status)) throw error;
    return empty(errorText(error), '', anchor('trade', {}, t('Otevřít Market', 'Open the Market'), 'btn btn-primary'), 'chat');
  }
  // An ongoing conversation opens as it is, unless there is a card to ask about.
  if (d.thread && !q.about) return (location.replace(href('message', { id: d.thread })), '');
  const start = q.about ? t('Ahoj, zajímá mě tvoje karta {0}.', 'Hi, I am interested in your card {0}.', [String(q.about).slice(0, 120)]) + ' ' : '';
  return (
    pageHead({ title: t('Napsat @', 'Message @') + d.handle, back: ['collector', { handle: d.handle }, '@' + d.handle] }) +
    '<form class="panel form-grid" data-form="msg-start"><input type="hidden" name="to" value="' + e(d.handle) + '">' +
    '<label class="field"><span class="field-label">' + t('Zpráva', 'Message') + '</span><textarea class="input msg-text" name="body" rows="5" maxlength="2000" required>' + e(start) + '</textarea></label>' +
    '<p class="fineprint">' + e(t('@{0} uvidí tvou přezdívku. Odpověď najdeš v Profil → Zprávy.', '@{0} will see your handle. You will find the reply in Profile → Messages.', [d.handle])) + '</p>' +
    '<p class="form-error" role="alert"></p><div class="form-actions"><button class="btn btn-primary" type="submit">' + icon('check', 18) + '<span>' + t('Odeslat', 'Send') + '</span></button></div></form>'
  );
}

/** #message-new?t=<showcase token> */
export async function messageNewView(q) {
  if (q.to) return writeToCollector(q);
  let d;
  try {
    d = await api('v2/showcase?t=' + encodeURIComponent(q.t || '') + '&page=1&nocount=1');
  } catch (error) {
    if (error.status !== 404) throw error;
    return empty(t('Výloha není dostupná', 'This showcase is not available'), '', '', 'eyeoff');
  }
  return (
    pageHead({ title: t('Napsat majiteli', 'Write to the owner'), sub: e(d.collection.name), back: ['showcase', { t: q.t }, d.collection.name] }) +
    '<form class="panel form-grid" data-form="msg-start"><input type="hidden" name="showcase" value="' + e(q.t) + '">' +
    '<label class="field"><span class="field-label">' + t('Zpráva', 'Message') + '</span><textarea class="input msg-text" name="body" rows="5" maxlength="2000" required></textarea></label>' +
    '<p class="fineprint">' + e(state.user?.member
      ? t('Majitel uvidí tvou přezdívku. Odpověď najdeš v Profil → Zprávy.', 'The owner will see your handle. You will find the reply in Profile → Messages.')
      : t('Nemáš účet, takže majitel uvidí jen „external“ a číslo. Odpověď uvidíš v Profil → Zprávy v tomto prohlížeči.', 'You have no account, so the owner sees only “external” and a number. You will see the reply in Profile → Messages in this browser.')) + '</p>' +
    '<p class="form-error" role="alert"></p><div class="form-actions"><button class="btn btn-primary" type="submit">' + icon('check', 18) + '<span>' + t('Odeslat', 'Send') + '</span></button></div></form>'
  );
}

// The report button opens the shared safety form, also when Messages is the first screen loaded.
export { safetyActions, safetyForms } from './v2-safety.js';
export { pushActions } from './v2-calendar.js';
export const messagesForms = {
  'msg-start': async (b, form) => {
    try {
      const r = await api('v2/messages/start', { showcase: b.showcase, to: b.to, body: b.body });
      toast(t('Zpráva odeslána', 'Message sent'));
      location.hash = href('message', { id: r.thread });
    } catch (err) {
      fail(form, err);
    }
  },
  'msg-send': async (b, form, app) => {
    try {
      await api('v2/messages/send', { thread: Number(b.thread), body: b.body });
      await app?.render?.(true);
    } catch (err) {
      fail(form, err);
    }
  },
};
export const messagesActions = {
  'msg-close': async (btn, app) => {
    if (!confirm(t('Uzavřít konverzaci? Žádná strana už nebude moct psát.', 'Close the conversation? Neither side will be able to write any more.'))) return;
    await api('v2/messages/close', { thread: Number(btn.dataset.thread) });
    await app.render(true);
  },
};

/** The Zprávy row in Profile, with the unread count. */
export async function messagesRow() {
  const { n } = await api('v2/messages/unread').catch(() => ({ n: 0 }));
  return (
    '<section class="panel msg-entry"><div class="list">' +
    anchor('messages', {}, '<span class="row-icon">' + icon('chat', 18) + '</span><span class="row-main"><span class="row-title">' + t('Zprávy', 'Messages') + '</span><span class="row-sub">' +
      (n ? t('Nepřečtené konverzace: ', 'Unread conversations: ') + n : t('Domluva se sběrateli', 'Talks with collectors')) + '</span></span>' +
      (n ? '<span class="pill msg-count">' + n + '</span>' : '') + icon('right', 18), 'row') +
    '</div></section>'
  );
}

/** Marks the profile button while something is unread (checked on start and every two minutes). */
export async function checkUnread() {
  const { n } = await api('v2/messages/unread').catch(() => ({ n: 0 }));
  if (n) document.documentElement.dataset.unread = String(n);
  else delete document.documentElement.dataset.unread;
}
