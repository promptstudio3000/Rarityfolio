// Zprávy (server/messages.mjs): a plain messenger between users, started from a showcase.
// #messages lists the conversations (Profile → Zprávy), #message?id= shows one with a reply box,
// #message-new?t=<showcase token> writes to a showcase's owner. Text only: nothing is linked.
import { state, t, e, api, href, anchor, action, icon, pageHead, empty, date, toast, message } from './ui.js';

const ERRORS = {
  conversation_closed: ['Konverzace je uzavřená.', 'This conversation is closed.'],
  blocked: ['Této osobě teď nemůžeš psát.', 'You cannot write to this person.'],
  too_many_messages: ['Poslal jsi hodně zpráv. Zkus to za chvíli.', 'You sent many messages. Try again a bit later.'],
  owner_busy: ['Majitel sbírky dnes dostal hodně zpráv od návštěvníků bez účtu. Přihlas se, nebo to zkus zítra.', 'The collection owner got many messages from visitors without an account today. Sign in or try again tomorrow.'],
  message_empty: ['Napiš zprávu.', 'Write a message.'],
};
const errorText = (err) => (ERRORS[err?.message] ? t(...ERRORS[err.message]) : message(err));
const fail = (form, err) => {
  const out = form.querySelector('.form-error');
  if (out) out.textContent = errorText(err);
  else throw err;
};
const when = (iso) => (iso ? date(iso.replace(' ', 'T') + (iso.endsWith('Z') ? '' : 'Z')) : '');
const who = (w) => (w.owner ? w.label + ' · ' + t('majitel sbírky', 'collection owner') : w.label);
const text = (s) => e(s).replace(/\n/g, '<br>');

/** #messages */
export async function messagesView(q = {}) {
  const r = await api('v2/messages?page=' + encodeURIComponent(q.page || 1));
  const row = (x) =>
    anchor('message', { id: x.id },
      '<span class="row-icon">' + icon(x.with.external ? 'user' : 'chat', 18) + '</span><span class="row-main"><span class="row-title">' + (x.unread ? '<b class="msg-dot" aria-label="' + e(t('Nepřečteno', 'Unread')) + '"></b>' : '') + e(who(x.with)) + '</span>' +
      '<span class="row-sub">' + (x.role === 'owner' ? e(x.collection) + ' · ' : '') + (x.last ? (x.last.mine ? t('Ty: ', 'You: ') : '') + e(x.last.text || t('Zpráva odstraněna', 'Message removed')) : '') + '</span></span>' +
      '<span class="row-end muted">' + when(x.last_at) + (x.closed ? ' ' + icon('lock', 14) : '') + '</span>', 'row' + (x.unread ? ' is-unread' : ''));
  return (
    pageHead({ title: t('Zprávy', 'Messages'), sub: e(t('Zprávy od lidí, kteří viděli tvou výlohu, a tvoje zprávy majitelům výloh.', 'Messages from people who saw your showcase, and yours to showcase owners.')), back: ['profile', {}, t('Profil', 'Profile')] }) +
    (r.threads.length
      ? '<section class="panel"><div class="list">' + r.threads.map(row).join('') + '</div></section>'
      : empty(t('Zatím žádné zprávy', 'No messages yet'), t('Napsat můžeš majiteli z jeho výlohy. Když sdílíš svou výlohu, zprávy od ostatních přijdou sem.', 'You can write to an owner from their showcase. When you share your showcase, messages from others arrive here.'), '', 'chat')) +
    (r.page > 1 ? anchor('messages', {...q,page:r.page-1}, t('Novější', 'Newer'), 'btn btn-ghost') : '') +
    (r.more ? anchor('messages', {...q,page:r.page+1}, t('Starší', 'Older'), 'btn btn-ghost') : '') +
    '<p class="fineprint">' + e(t('Zprávy jsou jen text. Nikdy neposílej hesla, čísla karet ani adresu, dokud si nejste jistí. Nevhodnou zprávu nahlas.', 'Messages are text only. Never send passwords, card numbers or your address until you are sure. Report anything inappropriate.')) + '</p>'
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
    r.role === 'owner' ? (r.with.member ? ' data-handle="' + e(String(r.with.label).replace(/^@/, '')) + '"' : ' data-guest="1"') : '';
  const report = (m) =>
    state.user?.member && !m.mine && !m.removed
      ? action('safety-report-open', icon('info', 14), 'icon-btn sm ghost', 'data-kind="message" data-ref="' + m.id + '"' + reportWho + ' aria-label="' + e(t('Nahlásit zprávu', 'Report message')) + '"')
      : '';
  const bubble = (m) =>
    '<div class="msg' + (m.mine ? ' is-mine' : '') + '"><div class="msg-bubble">' +
    (m.removed ? '<i class="muted">' + t('Zprávu odstranil moderátor.', 'A moderator removed this message.') + '</i>' : text(m.text)) +
    '</div><div class="msg-meta">' + when(m.created) + report(m) + '</div></div>';
  return (
    pageHead({ title: who(r.with), sub: r.role === 'owner' ? e(t('Výloha', 'Showcase') + ': ' + r.collection) : '', back: ['messages', {}, t('Zprávy', 'Messages')] }) +
    (r.role === 'owner' && r.with.external ? '<p class="fineprint msg-note">' + icon('info', 14) + ' ' + t('Píše host bez účtu. Neznáme jeho jméno ani kontakt; odpověď uvidí jen ve stejném prohlížeči.', 'A guest without an account is writing. We do not know their name or contact; they see your reply only in the same browser.') + '</p>' : '') +
    '<section class="msg-list">' + r.messages.map(bubble).join('') + '</section>' +
    (r.closed
      ? '<p class="muted msg-closed">' + icon('lock', 14) + ' ' + (r.closed_by_me ? t('Konverzaci jsi uzavřel. Další zprávy nepřijdou.', 'You closed this conversation. No more messages will arrive.') : t('Konverzace je uzavřená.', 'This conversation is closed.')) + '</p>'
      : '<form class="panel form-grid" data-form="msg-send"><input type="hidden" name="thread" value="' + r.id + '">' +
        '<label class="field"><span class="field-label">' + t('Odpověď', 'Reply') + '</span><textarea class="input msg-text" name="body" rows="3" maxlength="2000" required></textarea></label>' +
        '<p class="form-error" role="alert"></p><div class="form-actions"><button class="btn btn-primary" type="submit">' + icon('check', 18) + '<span>' + t('Odeslat', 'Send') + '</span></button>' +
        action('msg-close', icon('lock', 18) + '<span>' + t('Uzavřít konverzaci', 'Close conversation') + '</span>', 'btn btn-ghost', 'data-thread="' + r.id + '"') +
        '</div></form>')
  );
}

/** #message-new?t=<showcase token> */
export async function messageNewView(q) {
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
export const messagesForms = {
  'msg-start': async (b, form) => {
    try {
      const r = await api('v2/messages/start', { showcase: b.showcase, body: b.body });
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
      (n ? t('Nepřečtené konverzace: ', 'Unread conversations: ') + n : t('Zprávy k výlohám sbírek', 'Messages about collection showcases')) + '</span></span>' +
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
