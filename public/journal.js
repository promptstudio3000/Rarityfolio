// Historie změn: every change of the collection, newest first, each one revertible (and the
// revert revertible again). Server side: server/journal.mjs (/api/journal*).
import {
  state,
  t,
  e,
  f,
  api,
  anchor,
  action,
  label,
  icon,
  empty,
  pageHead,
  section,
  toast,
  message,
  photo,
  money,
  date,
  packText,
} from './ui.js';

const cut = (s, n = 60) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const quote = (s) => t('„', '“') + e(cut(String(s))) + t('“', '”');
const cardName = (c) => (c ? [c.name, c.variant, c.edition].filter(Boolean).join(' · ') : '');
const cardRef = (c) => (c?.id && !c.jp ? anchor('card', { id: c.id }, e(cardName(c))) : e(cardName(c) || '—'));
const signed = (d) => (d > 0 ? '+' : '−') + f(Math.abs(d));

const ORIGIN = {
  shop: ['obchod', 'shop'],
  pack: ['booster', 'pack'],
  trade: ['výměna', 'trade'],
  gift: ['dárek', 'gift'],
  other: ['jiné', 'other'],
};
const FIELD = {
  condition: ['stav', 'condition'],
  lang: ['jazyk', 'language'],
  price: ['cena', 'price'],
  acquired: ['pořízeno', 'acquired'],
  origin: ['původ', 'origin'],
  origin_note: ['k původu', 'origin note'],
  note: ['poznámka', 'note'],
  grade_id: ['certifikát', 'certificate'],
  album: ['album', 'binder'],
};
function fieldValue(field, v) {
  if (v == null || v === '') return '—';
  if (field === 'price') return e(money(v.amount, v.currency));
  if (field === 'acquired') return e(date(v));
  if (field === 'origin') return e(t(...(ORIGIN[v] || [v, v])));
  if (field === 'grade_id') return '#' + e(String(v));
  if (field === 'note' || field === 'origin_note' || field === 'album') return quote(v);
  return e(String(v));
}

/** One line per changed thing. */
function line(i) {
  switch (i.t) {
    case 'qty':
      return (
        '<b>' + signed(i.after - i.before) + '</b> × ' + cardRef(i.card) +
        (i.album ? ' · ' + e(i.album) : '') +
        ' <span class="journal-was">' + f(i.before) + ' → ' + f(i.after) + '</span>' +
        (i.details ? ' · ' + t('s detaily kusu', 'with copy details') : '')
      );
    case 'move':
      return cardRef(i.card) + ': ' + f(i.n) + ' ' + t('ks', 'pcs') + ' ' + t('z', 'from') + ' ' + quote(i.from || '?') + ' ' + t('do', 'to') + ' ' + quote(i.to || '?');
    case 'copy':
      if (i.op === 'edit')
        return (
          cardRef(i.card) + ': ' +
          i.changes.map(([field, was, is]) => t(...(FIELD[field] || [field, field])) + ' ' + fieldValue(field, was) + ' → ' + fieldValue(field, is)).join(' · ')
        );
      return (
        cardRef(i.card) + ': ' +
        {
          details: t('doplněny detaily kusu', 'copy details added'),
          forget: t('smazány detaily kusu', 'copy details cleared'),
          removed: t('kus odebrán', 'copy removed'),
          restored: t('kus vrácen', 'copy restored'),
        }[i.op]
      );
    case 'photo':
      return cardRef(i.card) + ': ' + { add: t('fotka kusu přidána', 'copy photo added'), remove: t('fotka kusu odebrána', 'copy photo removed'), replace: t('fotka kusu vyměněna', 'copy photo replaced') }[i.op];
    case 'note':
      return (
        t('Poznámka u ', 'Note on ') + cardRef(i.card) + ': ' +
        (i.before ? quote(i.before) + ' → ' : '') +
        (i.after ? quote(i.after) : t('smazána', 'deleted'))
      );
    case 'grade': {
      const g = e([i.company, i.grade].filter(Boolean).join(' ')) + (i.certificate ? ' · ' + t('č. ', 'no. ') + e(i.certificate) : '');
      return { add: t('Certifikát ', 'Certificate ') + g, remove: t('Odebrán certifikát ', 'Removed certificate ') + g, edit: t('Upraven certifikát ', 'Edited certificate ') + g }[i.op] + ' · ' + cardRef(i.card);
    }
    case 'album':
      if (i.op === 'rename') return t('Album ', 'Binder ') + quote(i.before) + ' → ' + quote(i.after);
      return (i.op === 'add' ? t('Nové album ', 'New binder ') : t('Smazané album ', 'Deleted binder ')) + quote(i.name);
    case 'sealed': {
      const b = i.before || { qty: 0, opened: 0 },
        a = i.after || { qty: 0, opened: 0 };
      return (
        e(i.name) + ': ' +
        (b.qty !== a.qty ? f(b.qty) + ' → ' + f(a.qty) + ' ' + t('ks', 'pcs') : '') +
        (b.opened !== a.opened ? (b.qty !== a.qty ? ' · ' : '') + t('otevřeno ', 'opened ') + f(b.opened) + ' → ' + f(a.opened) : '')
      );
    }
    case 'jp':
      return '<b>' + signed(i.after - i.before) + '</b> × ' + e(i.card.name) + ' · ' + e(i.variant) + ' <span class="journal-was">JP · ' + f(i.before) + ' → ' + f(i.after) + '</span>';
    case 'goal':
      return t('Cíl ', 'Goal ') + quote(i.name) + ' · ' + { add: t('přidán', 'added'), remove: t('odebrán', 'removed'), edit: t('upraven', 'edited') }[i.op];
    case 'wish':
      return 'Wishlist: ' + { add: t('přidáno ', 'added '), remove: t('odebráno ', 'removed '), edit: t('upraveno ', 'edited ') }[i.op] + cardRef(i.card);
    case 'listing':
      return (i.kind === 'want' ? t('Hledám', 'Wanted') : t('Nabídka k výměně', 'Offered for trade')) + ': ' + cardRef(i.card) + ' <span class="journal-was">' + f(i.before) + ' → ' + f(i.after) + (packText(i) ? ' · ' + e(packText(i)) : '') + '</span>';
    case 'assign':
      return t('Přiřazeno z importu: ', 'Assigned from import: ') + f(i.n);
    case 'space':
      return t('Sbírka ', 'Collection ') + quote(i.name) + ' · ' + { add: t('založena', 'created'), remove: t('smazána', 'deleted'), edit: t('upravena', 'edited') }[i.op];
    case 'item':
      return quote(i.name) + ' · ' + { add: t('přidáno', 'added'), remove: t('smazáno', 'deleted'), edit: t('upraveno', 'edited') }[i.op];
    default:
      return '';
  }
}

const KIND = {
  'remove-printing': ['Tisk odebrán z alba', 'Printing removed from binder'],
  album: ['Nové album', 'New binder'],
  'album-rename': ['Album přejmenováno', 'Binder renamed'],
  'album-delete': ['Album smazáno', 'Binder deleted'],
  note: ['Poznámka', 'Note'],
  grade: ['Certifikát přidán', 'Certificate added'],
  ungrade: ['Certifikát odebrán', 'Certificate removed'],
  settle: ['Výměna', 'Trade'],
  listing: ['Výměny', 'Trades'],
  wishlist: ['Wishlist', 'Wishlist'],
  'assign-source': ['Přiřazení z importu', 'Assigned from import'],
  pack: ['Balíček', 'Pack'],
  'v2/copy': ['Detaily kusu', 'Copy details'],
  'v2/copy-remove': ['Kus odebrán', 'Copy removed'],
  'v2/copy-photo': ['Fotka kusu', 'Copy photo'],
  'v2/import-commit': ['Import ze souboru', 'File import'],
  'v2/sealed': ['Zapečetěné produkty', 'Sealed products'],
  'v2/sealed-open': ['Otevření balení', 'Opened a product'],
  'v2/sealed-remove': ['Zapečetěné produkty', 'Sealed products'],
  'v2/jp-holding': ['Japonské karty', 'Japanese cards'],
  'v2/goal': ['Cíl sbírky', 'Collection goal'],
  'v2/goal-remove': ['Cíl sbírky', 'Collection goal'],
  'v2/trade-action': ['Výměna', 'Trade'],
  'v2/collections': ['Vlastní sbírka', 'Own collection'],
  'v2/collections/remove': ['Vlastní sbírka', 'Own collection'],
  'v2/items': ['Předmět ve sbírce', 'Collection item'],
  'v2/items/remove': ['Předmět smazán', 'Item deleted'],
  'v2/items/split': ['Předmět rozdělen', 'Item split'],
  'v2/items/photo': ['Fotka předmětu', 'Item photo'],
  'v2/items/photo-edit': ['Fotka předmětu', 'Item photo'],
  'v2/collection/field': ['Pole sbírky', 'Collection field'],
  'v2/collection/album': ['Album sbírky', 'Collection album'],
};
/** Headline of a change: what kind of step it was. */
export function changeTitle(c) {
  const first = c.items[0];
  if (c.items.length === 1 && first && (first.t === 'qty' || first.t === 'jp')) {
    const d = first.after - first.before;
    return d > 0
      ? first.before === 0 ? t('Přidáno do sbírky', 'Added to collection') : t('Přidán kus', 'Copy added')
      : first.after === 0 ? t('Odebráno ze sbírky', 'Removed from collection') : t('Odebrán kus', 'Copy removed');
  }
  if (c.items.length === 1 && first?.t === 'move') return t('Přesun mezi alby', 'Moved between binders');
  if (KIND[c.kind]) return t(...KIND[c.kind]);
  return t('Úprava sbírky', 'Collection edit');
}
const ICON = { space: 'box', item: 'box', album: 'binder', note: 'note', grade: 'award', sealed: 'box', wish: 'heart', listing: 'trade', goal: 'star', photo: 'image', assign: 'sparkles' };
function thumb(c) {
  const card = c.items.find((i) => i.card?.image)?.card;
  if (card) return '<span class="row-thumb">' + photo(card) + '</span>';
  const kind = c.items[0]?.t;
  return '<span class="row-icon">' + icon(ICON[kind] || (/trade|settle/.test(c.kind) ? 'trade' : 'binder'), 20) + '</span>';
}
const time = (iso) => new Intl.DateTimeFormat(state.lang, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
function dayLabel(iso) {
  const d = new Date(iso),
    today = new Date();
  const key = (x) => x.toDateString();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (key(d) === key(today)) return t('Dnes', 'Today');
  if (key(d) === key(yesterday)) return t('Včera', 'Yesterday');
  return new Intl.DateTimeFormat(state.lang, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}),
  }).format(d);
}
function button(c) {
  if (c.can === 'undo')
    return action('journal-undo', label('undo', t('Vrátit', 'Undo'), 16), 'btn btn-secondary btn-sm', 'data-id="' + c.id + '" aria-label="' + t('Vrátit tuto změnu', 'Undo this change') + '"');
  if (c.can === 'redo')
    return action('journal-redo', label('redo', t('Obnovit', 'Redo'), 16), 'btn btn-ghost btn-sm', 'data-id="' + c.id + '" aria-label="' + t('Obnovit tuto změnu', 'Redo this change') + '"');
  if (c.why === 'trade') return '<span class="mini-chip">' + t('Výměnu nelze vrátit', 'Trades stay') + '</span>';
  return '';
}
function row(c) {
  const lines = c.items.map(line).filter(Boolean);
  return (
    '<div class="row journal-row' + (c.undone ? ' is-undone' : '') + '" data-change="' + c.id + '">' +
    thumb(c) +
    '<div class="row-main"><span class="row-title">' + e(changeTitle(c)) +
    (c.undone ? ' <span class="mini-chip">' + t('Vráceno', 'Undone') + (c.undoneAt ? ' ' + time(c.undoneAt) : '') + '</span>' : '') +
    '</span>' +
    lines.map((l) => '<span class="row-sub journal-line">' + l + '</span>').join('') +
    (c.more ? '<span class="row-sub">' + t('a další změny: ', 'and more changes: ') + f(c.more) + '</span>' : '') +
    '<span class="row-sub journal-time">' + time(c.at) + '</span></div>' +
    '<div class="row-end">' + button(c) + '</div></div>'
  );
}

export async function journalView(q) {
  const data = await api('journal?' + new URLSearchParams(Object.entries({ before: q.before, card: q.card }).filter(([, v]) => v)));
  const cardName = q.card ? data.items.flatMap((c) => c.items).find((i) => i.card?.id === q.card)?.card.name : '';
  const head = pageHead({
    title: t('Historie změn', 'Change history'),
    hint: ['changes', t('Každou úpravu sbírky jde vrátit. Tu poslední vrátí i ⌘Z / Ctrl+Z.', 'Every collection edit can be undone. ⌘Z / Ctrl+Z undoes the latest.')],
    back: q.card ? ['card', { id: q.card }, cardName || t('Karta', 'Card')] : null,
  });
  const filter = q.card
    ? '<div class="chip-row journal-filter">' +
      anchor('changes', {}, '<span>' + e(cardName || q.card) + '</span>' + icon('x', 14), 'pill-link removable', 'aria-label="' + t('Zrušit filtr', 'Clear filter') + '"') +
      '</div>'
    : '';
  if (!data.items.length)
    return (
      head + filter +
      empty(
        q.before ? t('Starší změny tu nejsou', 'No older changes') : t('Zatím žádné změny', 'No changes yet'),
        t('Jakmile přidáš, odebereš nebo upravíš kartu, objeví se tady a půjde vrátit.', 'Once you add, remove or edit a card it shows up here and can be undone.'),
        anchor('collection', {}, label('binder', t('Moje sbírka', 'My collection')), 'btn btn-primary'),
        'clock',
      )
    );
  const days = [];
  for (const c of data.items) {
    const d = dayLabel(c.at);
    if (days.at(-1)?.label !== d) days.push({ label: d, items: [] });
    days.at(-1).items.push(c);
  }
  return (
    head + filter +
    days.map((d) => section(e(d.label), '', 'journal-day') + '<div class="panel flush"><div class="list">' + d.items.map(row).join('') + '</div></div>').join('') +
    '<nav class="journal-pager">' +
    (q.before ? anchor('changes', { card: q.card }, label('left', t('Nejnovější', 'Newest'), 16), 'btn btn-ghost btn-sm') : '') +
    (data.more ? anchor('changes', { card: q.card, before: data.more }, label('right', t('Starší změny', 'Older changes'), 16), 'btn btn-secondary btn-sm') : '') +
    '</nav>'
  );
}

/* ---------------- Undo / redo ---------------- */
const REASON = {
  trade: ['Výměnu nejde vrátit jednostranně.', 'A trade cannot be undone one-sidedly.'],
  foreign: ['Tuto změnu provedl někdo jiný.', 'Someone else made this change.'],
  outside: ['Položky se mezitím změnily mimo historii, vrácení by je přepsalo.', 'These items changed outside the history; undoing would overwrite them.'],
  later_locked: ['Na změnu navázala výměna, kterou vrátit nejde.', 'A trade builds on this change and cannot be undone.'],
  nothing: ['Není co vrátit.', 'Nothing to undo.'],
};
const ERRORS = {
  journal_depends: ['Na změnu navazují další úpravy (třeba karty v albu). Vrať nejdřív je.', 'Later edits depend on this change (e.g. cards in the binder). Undo them first.'],
  journal_conflict: ['Položky se mezitím změnily. Načti historii znovu.', 'The items changed meanwhile. Reload the history.'],
  journal_blocked: ['Tuto změnu už nejde vrátit beze ztráty dat.', 'This change can no longer be undone without losing data.'],
  change_undone: ['Změna už je vrácená.', 'This change is already undone.'],
  change_active: ['Změna už je obnovená.', 'This change is already redone.'],
  change_not_found: ['Změna už v historii není.', 'This change is no longer in the history.'],
};
const fault = (err) => (ERRORS[err.message] ? t(...ERRORS[err.message]) : message(err));

/**
 * Reverts (or redoes) change `id`. When later edits touched the same cards, asks whether to
 * revert them too. Returns true when something changed.
 */
async function revert(id, redo, ctx) {
  const path = redo ? 'journal/redo' : 'journal/undo';
  let r;
  try {
    r = await api(path, { id });
    if (!r.ok && r.reason === 'later') {
      const n = r.later.length;
      const ok = await ctx.ask(
        t('Stejné karty později změnil{0}: ', 'Later edits changed the same cards ({0}): ', [t(n === 1 ? 'a 1 další úprava' : 'y další úpravy (' + n + ')', n)]) +
          r.later.map(changeTitle).join(', ') + '. ' + t('Vrátit i je?', 'Undo them too?'),
        t('Vrátit vše', 'Undo all'),
        true,
      );
      if (!ok) return false;
      r = await api(path, { id, cascade: true });
    }
  } catch (err) {
    toast(fault(err), { tone: 'error' });
    return false;
  }
  if (!r.ok) {
    toast(REASON[r.reason] ? t(...REASON[r.reason]) : t('Změnu nejde vrátit.', 'This change cannot be undone.'), { tone: 'error' });
    return false;
  }
  done(r, redo, ctx);
  return true;
}
/** Toast after a revert, offering the opposite step. */
function done(r, redo, ctx) {
  const what = r.item ? changeTitle(r.item) : '';
  const extra = r.undone?.length ? ' (+' + f(r.undone.length) + ')' : '';
  toast((redo ? t('Obnoveno', 'Redone') : t('Vráceno', 'Undone')) + (what ? ' · ' + what : '') + extra, {
    action: {
      label: redo ? t('Vrátit', 'Undo') : t('Znovu', 'Redo'),
      run: async () => {
        if (await revert(r.item.id, !redo, ctx)) await ctx.refresh();
      },
    },
  });
}

export const journalActions = {
  async 'journal-undo'(btn, ctx) {
    btn.disabled = true;
    if (await revert(Number(btn.dataset.id), false, ctx)) await ctx.refresh();
    else btn.disabled = false;
  },
  async 'journal-redo'(btn, ctx) {
    btn.disabled = true;
    if (await revert(Number(btn.dataset.id), true, ctx)) await ctx.refresh();
    else btn.disabled = false;
  },
};

/** ⌘Z / Ctrl+Z outside text fields: reverts the newest change of the last two hours. */
export async function undoLatest(ctx) {
  let r;
  try {
    r = await api('journal/undo', { last: true });
  } catch (err) {
    return toast(fault(err), { tone: 'error' });
  }
  if (!r.ok) return toast(REASON[r.reason] ? t(...REASON[r.reason]) : t('Změnu nejde vrátit.', 'This change cannot be undone.'), { tone: r.reason === 'nothing' ? 'ok' : 'error' });
  done(r, false, ctx);
  await ctx.refresh();
}

/**
 * Toast for a change just made (state.lastChange comes from the response header) with an Undo
 * that reverts exactly that change through the history.
 */
export function offerUndo(text, ctx) {
  const id = state.lastChange;
  state.lastChange = null;
  if (!id) return toast(text);
  toast(text, {
    action: {
      label: t('Vrátit', 'Undo'),
      run: async () => {
        if (await revert(id, false, ctx)) await ctx.refresh();
      },
    },
  });
}
