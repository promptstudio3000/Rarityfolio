// AI grading G6 · grading several cards (#grade-batch, design/GRADING-AI.md kap. 5.6).
// Pick owned printings (by set and price), make a batch of draft reports, then photograph them
// one after another on the centering screen (?batch=…); the AI jobs wait in the queue when the
// hourly limit is used up. The batch page shows the progress and, for finished cards, the score,
// the odds of a PSA 10 and the submission plan.
import { state, t, e, icon, api, action, anchor, href, pageHead, toast, photo, money, date } from './ui.js';
import { centeringIcon, openPlanFor } from './v2-grade-centering.js';

let pick = null; // { data, chosen: Set(printing) }
let timer = 0;
const say = (err) =>
  ({
    batch_empty: t('Vyber aspoň jednu kartu.', 'Pick at least one card.'),
    batch_too_big: t('Dávka může mít nejvýš 60 karet.', 'A batch can hold at most 60 cards.'),
    report_limit: t('Máš uloženo maximum měření. Smaž některá starší.', 'You have the maximum of saved measurements. Delete some.'),
    batch_limit: t('Máš maximum dávek. Smaž starší.', 'You have the maximum of batches. Delete older ones.'),
  })[err?.message] || t('Akci se nepodařilo dokončit', 'Could not complete the action') + (err?.message ? ' (' + err.message + ')' : '');

const statusText = (it) =>
  it.status === 'draft'
    ? t('Čeká na focení', 'Waiting for photos')
    : it.status === 'measured'
      ? t('Změřeno, bez AI', 'Measured, no AI')
      : it.status === 'queued'
        ? it.waiting
          ? t('Ve frontě, čeká na hodinový limit AI', 'Queued, waiting for the hourly AI limit')
          : t('Ve frontě na AI', 'Queued for the AI')
        : it.status === 'ai_running'
          ? t('AI hodnotí…', 'The AI is grading…')
          : it.status === 'done'
            ? t('Hotovo', 'Done')
            : t('AI se nepovedla', 'AI failed');

export async function batchView(q) {
  clearTimeout(timer);
  if (q.id) return detail(q.id);
  const [list, cand] = await Promise.all([api('v2/grade-batches'), api('v2/grade-batch-candidates?' + new URLSearchParams({ currency: state.lang === 'en' ? 'EUR' : 'CZK', ...(q.set ? { set: q.set } : {}), ...(q.min ? { min: q.min } : {}) }))]);
  pick = { data: cand, chosen: new Set(cand.items.slice(0, 20).map((x) => x.printing)) };
  return (
    pageHead({
      title: t('Gradování více karet', 'Grading several cards'),
      eyebrow: t('AI grading', 'AI grading'),
      back: ['grades', {}, t('Grading', 'Grading')],
      sub: e(t('Vyber karty ze sbírky. Pak je nafotíš jednu po druhé a AI je ohodnotí ve frontě (limit ' + 30 + ' karet za hodinu, další počkají).', 'Pick cards from your collection, photograph them one after another and the AI grades them in a queue (30 cards an hour; the rest wait).')),
    }) +
    (list.batches.length
      ? '<section class="panel"><div class="panel-head"><h2>' +
        icon('layers', 18) +
        t('Moje dávky', 'My batches') +
        '</h2></div><div class="list">' +
        list.batches
          .map(
            (b) =>
              '<div class="row"><span class="row-main">' +
              anchor('grade-batch', { id: b.id }, e(b.title || t('Dávka ', 'Batch ') + b.id), 'row-title') +
              '<span class="row-sub">' +
              e(t('hotovo ' + (b.done || 0) + ' z ' + b.total + ', čeká na focení ' + (b.draft || 0), (b.done || 0) + ' of ' + b.total + ' done, ' + (b.draft || 0) + ' to photograph') + ' · ' + date(b.created)) +
              '</span></span><span class="row-end">' +
              action('gb-delete', icon('trash', 18), 'icon-btn sm', 'data-id="' + b.id + '" aria-label="' + e(t('Smazat dávku', 'Delete batch')) + '"') +
              '</span></div>',
          )
          .join('') +
        '</div></section>'
      : '') +
    '<section class="panel gb-new"><div class="panel-head"><h2>' +
    icon('plus', 18) +
    t('Nová dávka', 'New batch') +
    '</h2></div>' +
    (cand.total
      ? '<form class="gb-filter" data-gb-filter><label class="field"><span class="field-label">' +
        t('Edice', 'Set') +
        '</span><select class="input" name="set"><option value="">' +
        t('Všechny vlastněné', 'All owned') +
        '</option>' +
        cand.sets.map((s) => '<option value="' + e(s.id) + '"' + (q.set === s.id ? ' selected' : '') + '>' + e(s.name + ' · ' + s.n) + '</option>').join('') +
        '</select></label><label class="field"><span class="field-label">' +
        t('Cena od', 'Price from') +
        ' (' +
        cand.currency +
        ')</span><input class="input" type="number" min="0" step="any" name="min" value="' +
        e(q.min || '') +
        '"></label></form>' +
        '<label class="field"><span class="field-label">' +
        t('Název dávky', 'Batch name') +
        '</span><input class="input" name="gb-title" maxlength="120" placeholder="' +
        e(t('např. Holo karty na PSA', 'e.g. Holos for PSA')) +
        '"></label><div class="gb-list" data-gb-list>' +
        listHtml() +
        '</div><div class="gc-save-row">' +
        action('gb-create', icon('check', 18) + '<span>' + t('Vytvořit dávku', 'Create the batch') + '</span>', 'btn btn-primary') +
        '<small class="muted" data-gb-count></small></div>'
      : '<p class="muted">' + e(t('Ve sbírce zatím nemáš žádné karty.', 'Your collection has no cards yet.')) + '</p>') +
    '</section>'
  );
}
function listHtml() {
  const { data, chosen } = pick;
  return (
    '<div class="list">' +
    data.items
      .map(
        (x) =>
          '<label class="row gb-cand"><input type="checkbox" value="' +
          e(x.printing) +
          '"' +
          (chosen.has(x.printing) ? ' checked' : '') +
          '><span class="row-main"><span class="row-title">' +
          e(x.name) +
          '</span><span class="row-sub">' +
          e([x.set_name, '#' + x.number, [x.variant, x.edition].filter(Boolean).join(' · '), x.qty + '×'].filter(Boolean).join(' · ')) +
          '</span></span><span class="row-end">' +
          (x.raw != null ? money(x.raw, data.currency) : '—') +
          '</span></label>',
      )
      .join('') +
    '</div>' +
    (data.total > data.items.length ? '<p class="fineprint">' + e(t('Zobrazeno ' + data.items.length + ' nejcennějších z ' + data.total + '.', 'Showing the ' + data.items.length + ' most valuable of ' + data.total + '.')) + '</p>' : '')
  );
}

async function detail(id) {
  const b = await api('v2/grade-batch?id=' + encodeURIComponent(id));
  const next = b.items.find((x) => x.status === 'draft');
  const pctOf = (v) => Math.round((v || 0) * 100) + ' %';
  const done = b.items.filter((x) => x.status === 'done');
  return (
    pageHead({
      title: b.title || t('Dávka ', 'Batch ') + b.id,
      eyebrow: t('AI grading · dávka', 'AI grading · batch'),
      back: ['grade-batch', {}, t('Dávky', 'Batches')],
      sub: e(t('Hotovo ' + b.counts.done + ' z ' + b.counts.total + '. Ve frontě ' + b.counts.queued + ', čeká na focení ' + b.counts.draft + '.', b.counts.done + ' of ' + b.counts.total + ' done. ' + b.counts.queued + ' queued, ' + b.counts.draft + ' to photograph.')),
      actions: next ? anchor('centering', { report: next.report, batch: b.id }, icon('camera', 18) + '<span>' + t('Vyfotit další kartu', 'Photograph the next card') + '</span>', 'btn btn-primary') : '',
    }) +
    '<section class="panel gb-detail" data-gb-batch="' +
    b.id +
    '"><span class="gc-bar gb-progress"><i style="width:' +
    Math.round((b.counts.done / Math.max(1, b.counts.total)) * 100) +
    '%"></i></span><div class="list">' +
    [...b.items]
      .sort((x, y) => (y.score?.p10 ?? -1) - (x.score?.p10 ?? -1))
      .map(
        (x) =>
          '<div class="row"><span class="row-thumb">' +
          photo({ id: x.card.id, name: x.card.name, image: x.card.image }) +
          '</span><span class="row-main">' +
          anchor('centering', { report: x.report, batch: b.id }, e(x.card.name || '—'), 'row-title') +
          '<span class="row-sub">' +
          e([x.card.set_name, '#' + x.card.number, [x.printing.variant, x.printing.edition].filter(Boolean).join(' · '), statusText(x)].filter(Boolean).join(' · ')) +
          '</span></span><span class="row-end">' +
          (x.score
            ? '<span class="gc-odds-10">PSA ' + e(x.score.psa || '—') + ' · 10: ' + pctOf(x.score.p10) + '</span><span class="chip accent">' + e(String(x.score.score).replace('.', state.lang === 'en' ? '.' : ',')) + '</span>'
            : x.status === 'draft'
              ? anchor('centering', { report: x.report, batch: b.id }, icon('camera', 16) + '<span>' + t('Vyfotit', 'Photograph') + '</span>', 'btn btn-secondary btn-sm')
              : '') +
          '</span></div>',
      )
      .join('') +
    '</div>' +
    (done.length
      ? '<div class="gc-save-row">' +
        action('gb-plan', icon('box', 16) + '<span>' + t('Naplánovat zásilku z hotových', 'Plan a submission of the finished') + '</span>', 'btn btn-secondary btn-sm', 'data-ids="' + done.map((x) => x.report).join(',') + '"') +
        '</div><div data-gc-plan></div>'
      : '') +
    '</section>'
  );
}

export function mountBatch(main, q) {
  clearTimeout(timer);
  const filter = main.querySelector('[data-gb-filter]');
  filter?.addEventListener('change', () => {
    const f = new FormData(filter);
    location.hash = href('grade-batch', { set: f.get('set') || '', min: f.get('min') || '' });
  });
  const list = main.querySelector('[data-gb-list]');
  const count = () => {
    const n = pick?.chosen.size || 0;
    const el = main.querySelector('[data-gb-count]');
    if (el) el.textContent = t('Vybráno ' + n + ' z nejvýš 60.', n + ' picked, at most 60.');
  };
  list?.addEventListener('change', (ev) => {
    const box = ev.target.closest('input[type=checkbox]');
    if (!box || !pick) return;
    box.checked ? pick.chosen.add(box.value) : pick.chosen.delete(box.value);
    count();
  });
  count();
  // A batch with cards in the queue refreshes itself.
  const detailBox = main.querySelector('[data-gb-batch]');
  if (detailBox && /Ve frontě|queued|AI hodnotí|grading…/i.test(detailBox.textContent)) {
    const key = location.hash;
    timer = setTimeout(() => {
      if (location.hash === key) dispatchEvent(new HashChangeEvent('hashchange'));
    }, 6000);
  }
}

export const batchActions = {
  'gb-create': async (btn) => {
    const items = [...(pick?.chosen || [])].map((printing) => ({ printing }));
    const title = document.querySelector('[name="gb-title"]')?.value || '';
    btn.disabled = true;
    try {
      const b = await api('v2/grade-batch', { title, items, source: location.hash.split('?')[1] || '' });
      toast(t('Dávka vytvořena', 'Batch created'));
      location.hash = href('grade-batch', { id: b.id });
    } catch (err) {
      toast(say(err));
    } finally {
      btn.disabled = false;
    }
  },
  'gb-delete': async (btn, app) => {
    if (!confirm(t('Smazat dávku? Nezměřené karty z ní zmizí, změřené zůstanou v Gradingu.', 'Delete the batch? Unmeasured cards go, measured ones stay in Grading.'))) return;
    await api('v2/grade-batch-delete', { id: Number(btn.dataset.id) });
    await app.refresh();
  },
  'gb-plan': (btn) => openPlanFor(btn.closest('section').querySelector('[data-gc-plan]'), btn.dataset.ids, btn),
};
export { centeringIcon };
