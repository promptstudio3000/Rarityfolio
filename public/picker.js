// Picker sheet: one list of choices, a bottom sheet on a phone and a popover under its control on
// wider screens. It also stands in for every native <select>: the element stays in the page (forms
// and "change" handlers keep working), only its system menu is replaced.
import { t, e, icon } from './ui.js';

let current = null; // { options, pick, anchor }
const WIDE = '(min-width: 640px)';

function host() {
  let d = document.querySelector('#picker');
  if (d) return d;
  d = document.createElement('dialog');
  d.id = 'picker';
  document.body.append(d);
  d.addEventListener('click', (ev) => {
    if (ev.target === d || ev.target.closest('[data-picker-close]')) return d.close();
    const row = ev.target.closest('[data-picker-row]');
    if (!row || row.disabled) return;
    const chosen = current?.options[Number(row.dataset.pickerRow)];
    const done = current?.pick;
    d.close();
    if (chosen && done) done(chosen);
  });
  d.addEventListener('input', (ev) => {
    if (ev.target.matches('[data-picker-q]')) narrow(d, ev.target.value);
  });
  d.addEventListener('keydown', (ev) => {
    const rows = [...d.querySelectorAll('[data-picker-row]:not([hidden]):not(:disabled)')];
    if (!rows.length) return;
    const at = rows.indexOf(document.activeElement);
    const go = (i) => {
      ev.preventDefault();
      rows[Math.max(0, Math.min(rows.length - 1, i))].focus();
    };
    if (ev.key === 'ArrowDown') go(at + 1);
    else if (ev.key === 'ArrowUp') go(at < 0 ? rows.length - 1 : at - 1);
    else if (ev.key === 'Home' && at >= 0) go(0);
    else if (ev.key === 'End' && at >= 0) go(rows.length - 1);
    else if (ev.key === 'Enter' && ev.target.matches('[data-picker-q]')) {
      ev.preventDefault();
      rows[0].click();
    }
  });
  d.addEventListener('close', () => {
    const back = current?.anchor;
    current = null;
    d.innerHTML = '';
    if (back?.isConnected) back.focus({ preventScroll: true });
  });
  return d;
}

/** Hides the rows that do not contain the typed text, and groups left without a row. */
function narrow(d, text) {
  const needle = text.trim().toLowerCase();
  let shown = 0;
  for (const row of d.querySelectorAll('[data-picker-row]')) {
    row.hidden = !!needle && !row.dataset.find.includes(needle);
    shown += !row.hidden;
  }
  for (const head of d.querySelectorAll('.picker-group')) {
    let next = head.nextElementSibling,
      any = false;
    while (next && !next.classList.contains('picker-group')) {
      any ||= !next.hidden;
      next = next.nextElementSibling;
    }
    head.hidden = !any;
  }
  d.querySelector('.picker-none').hidden = shown > 0;
}

/** On wider screens the list opens right under (or above) the control that asked for it. */
function place(d, anchor) {
  d.style.cssText = '';
  d.classList.remove('is-anchored');
  if (!anchor || !matchMedia(WIDE).matches) return;
  const r = anchor.getBoundingClientRect();
  if (!r.width && !r.height) return;
  const gap = 6,
    edge = 12;
  const width = Math.min(Math.max(r.width, 260), 380, innerWidth - 2 * edge);
  const below = innerHeight - r.bottom - gap - edge,
    above = r.top - gap - edge;
  const up = below < 240 && above > below;
  d.classList.add('is-anchored');
  d.style.width = width + 'px';
  d.style.left = Math.max(edge, Math.min(r.left, innerWidth - width - edge)) + 'px';
  d.style.maxHeight = Math.max(160, Math.min(440, up ? above : below)) + 'px';
  if (up) d.style.bottom = innerHeight - r.top + gap + 'px';
  else d.style.top = r.bottom + gap + 'px';
}

/**
 * Opens the list. options: [{ value, label, sub?, group?, disabled?, lead?, end?, inset? }] where `lead`
 * is ready HTML shown before the label (an icon, a colour dot), `end` a short text at the end of the
 * row (a count) and `inset` moves the row under the one before it. `pick(option)` runs after the list
 * closes. A search box appears from thirteen choices up.
 */
export function pickSheet({ title = '', options = [], value = '', anchor = null, pick = null, search = options.length > 12 }) {
  const d = host();
  current = { options, pick, anchor };
  let group = null;
  const rows = options
    .map((o, i) => {
      const on = String(o.value) === String(value ?? '');
      const head = o.group && o.group !== group ? '<div class="picker-group">' + e(o.group) + '</div>' : '';
      group = o.group || null;
      return (
        head +
        '<button type="button" role="option" class="picker-row' +
        (on ? ' is-active' : '') +
        (o.inset ? ' is-inset' : '') +
        '" data-picker-row="' +
        i +
        '" data-find="' +
        e((o.label + ' ' + (o.sub || '') + ' ' + (o.group || '')).toLowerCase()) +
        '" aria-selected="' +
        on +
        '"' +
        (o.disabled ? ' disabled' : '') +
        '>' +
        (o.lead || '') +
        '<span class="row-main"><span class="row-title">' +
        e(o.label) +
        '</span>' +
        (o.sub ? '<span class="row-sub">' + e(o.sub) + '</span>' : '') +
        '</span>' +
        (o.end != null ? '<span class="picker-end">' + e(o.end) + '</span>' : '') +
        (on ? icon('check', 18) : '') +
        '</button>'
      );
    })
    .join('');
  d.innerHTML =
    '<div class="sheet picker-sheet"><div class="sheet-grab" aria-hidden="true"></div><div class="sheet-head"><h2 id="picker-title">' +
    e(title) +
    '</h2><button type="button" class="icon-btn ghost" data-picker-close aria-label="' +
    e(t('Zavřít', 'Close')) +
    '">' +
    icon('x') +
    '</button></div>' +
    (search
      ? '<label class="searchbox picker-search">' +
        icon('search', 18) +
        '<input class="input" type="search" data-picker-q autocomplete="off" enterkeyhint="search" placeholder="' +
        e(t('Hledat', 'Search')) +
        '" aria-label="' +
        e(t('Hledat v seznamu', 'Search the list')) +
        '"></label>'
      : '') +
    '<div class="picker-list" role="listbox" aria-labelledby="picker-title">' +
    rows +
    '<p class="fineprint picker-none" hidden>' +
    e(t('Nic neodpovídá.', 'Nothing matches.')) +
    '</p></div></div>';
  place(d, anchor);
  if (!d.open) d.showModal();
  const active = d.querySelector('.picker-row.is-active') || d.querySelector('.picker-row:not(:disabled)');
  // A phone keeps its keyboard down until the search box is tapped.
  const first = search && matchMedia(WIDE).matches ? d.querySelector('[data-picker-q]') : active;
  first?.focus({ preventScroll: true });
  // Only the list scrolls. scrollIntoView would also scroll the dialog, whose sheet is still below the
  // screen at this moment, so on iOS the sheet flew in from the top edge and then jumped down.
  const list = d.querySelector('.picker-list');
  if (active) {
    const a = active.getBoundingClientRect(),
      l = list.getBoundingClientRect();
    list.scrollTop += a.top - l.top - (l.height - a.height) / 2;
  }
}

/* ---------- Native selects ---------- */
function captionOf(select) {
  return (
    select.getAttribute('aria-label') ||
    select.closest('label, .field')?.querySelector('.field-label')?.textContent?.trim() ||
    select.title ||
    t('Vyber', 'Choose')
  );
}
function openFor(select) {
  const options = [...select.options].map((o) => ({
    value: o.value,
    label: o.label || o.textContent,
    group: o.parentElement.tagName === 'OPTGROUP' ? o.parentElement.label : '',
    disabled: o.disabled,
  }));
  pickSheet({
    title: captionOf(select),
    options,
    value: select.value,
    // The sort button hides its select; the visible control is the label around it.
    anchor: select.offsetWidth > 8 && getComputedStyle(select).opacity !== '0' ? select : select.closest('label, .select') || select,
    pick(o) {
      if (!select.isConnected || select.value === o.value) return;
      select.value = o.value;
      select.dispatchEvent(new Event('input', { bubbles: true }));
      select.dispatchEvent(new Event('change', { bubbles: true }));
    },
  });
}
const usable = (s) => s && !s.disabled && !s.multiple && !s.hasAttribute('data-native');
/** The select under a click. Selects ignore the pointer (app.css), so the click lands on what wraps them. */
function selectAt(ev) {
  const el = ev.target;
  if (!(el instanceof Element) || el.closest('#picker, input, button, a, textarea')) return null;
  const wrap = el.closest('.select, label');
  const inWrap = wrap ? [...wrap.querySelectorAll('select')] : [];
  if (inWrap.length === 1) return inWrap[0];
  return (
    [...(wrap || el).querySelectorAll('select')].find((s) => {
      const r = s.getBoundingClientRect();
      return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
    }) || null
  );
}
const OPEN_KEYS = new Set(['Enter', ' ', 'ArrowDown', 'ArrowUp', 'F4']);
export function installSelectPicker() {
  document.addEventListener(
    'click',
    (ev) => {
      const s = selectAt(ev);
      if (!usable(s)) return;
      ev.preventDefault(); // a label would hand the click on to its select
      openFor(s);
    },
    true,
  );
  document.addEventListener('keydown', (ev) => {
    const s = ev.target;
    if (!(s instanceof HTMLSelectElement) || !usable(s) || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (!OPEN_KEYS.has(ev.key) && ev.key.length !== 1) return;
    ev.preventDefault();
    openFor(s);
  });
}
