// Screenreview viewer (server/screenreview.mjs): browse the latest screenshots by collection,
// screen, device and theme; write comments per screenshot and mark them fixed.
const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const DEVICES = [
  ['desktop', 'Desktop'],
  ['tablet', 'Tablet'],
  ['mobile', 'Mobil web'],
  ['ios-phone', 'iPhone app'],
  ['ios-tablet', 'iPad app'],
];
const DEVICE_NAME = Object.fromEntries(DEVICES);
const COLLECTION_ORDER = ['pokemon', 'mtg', 'ygo', 'op', 'coins', 'custom', 'common', 'public'];
const STATUS_NAME = { open: 'otevřený', fixed: 'opraveno', wontfix: 'neřešit' };
const PREFS = 'screenreview-filters';

const state = {
  view: 'shots',
  run: 'latest',
  runs: [],
  shots: [],
  comments: [],
  f: { collection: '', devices: [], theme: 'light', q: '', onlyCommented: false, status: 'open' },
  list: [], // shots in the order shown, for ←/→ in the detail
  current: null,
};
try {
  Object.assign(state.f, JSON.parse(localStorage.getItem(PREFS) || '{}'));
} catch {}
const savePrefs = () => {
  try {
    localStorage.setItem(PREFS, JSON.stringify(state.f));
  } catch {}
};

async function api(path, opts = {}) {
  const res = await fetch('/screenreview/api/' + path, {
    ...opts,
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}
const img = (s) => '/screenreview/img/' + encodeURIComponent(s.run) + '/' + s.file.split('/').map(encodeURIComponent).join('/');
const commentsOf = (key) => state.comments.filter((c) => c.key === key);
const openOf = (key) => commentsOf(key).filter((c) => c.status === 'open').length;
const collectionName = (key) => state.shots.find((s) => s.collection === key)?.collectionName || key;
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const problems = (s) => {
  const f = s.facts || {};
  return (f.pageOverflowX ? 1 : 0) + (f.errors?.length ? 1 : 0) + (f.wide?.length ? 1 : 0);
};

/* ---------------- loading ---------------- */

async function loadRuns() {
  state.runs = (await api('runs')).runs;
  $('#run').innerHTML =
    '<option value="latest">Nejnovější ze všech sad</option>' +
    state.runs
      .map((r) => '<option value="' + esc(r.id) + '">' + esc(fmtTime(r.created) + ' · ' + r.source + ' · ' + r.count + ' snímků' + (r.label ? ' · ' + r.label : '')) + '</option>')
      .join('');
  $('#run').value = state.run;
}
async function loadShots() {
  state.shots = (await api('shots?run=' + encodeURIComponent(state.run))).shots;
}
async function loadComments() {
  state.comments = (await api('comments')).comments;
  const open = state.comments.filter((c) => c.status === 'open').length;
  $('#open-count').textContent = open || '';
}

/* ---------------- filters ---------------- */

function chip(group, value, label, on, count) {
  return '<button class="chip' + (on ? ' on' : '') + '" data-f="' + group + '" data-v="' + esc(value) + '">' + esc(label) + (count != null ? '<small>' + count + '</small>' : '') + '</button>';
}
function renderFilters() {
  const f = state.f;
  const cols = [...new Set(state.shots.map((s) => s.collection))].sort((a, b) => COLLECTION_ORDER.indexOf(a) - COLLECTION_ORDER.indexOf(b));
  const devs = new Set(state.shots.map((s) => s.device));
  let html = '';
  if (state.view === 'shots') {
    html +=
      '<div class="fgroup"><span>Sbírka</span>' + chip('collection', '', 'Vše', !f.collection) +
      cols.map((c) => chip('collection', c, collectionName(c), f.collection === c, state.shots.filter((s) => s.collection === c && s.theme === 'light' && s.device === 'desktop').length || null)).join('') +
      '</div>' +
      '<div class="fgroup"><span>Zařízení</span>' +
      DEVICES.filter(([d]) => devs.has(d)).map(([d, name]) => chip('devices', d, name, !f.devices.length || f.devices.includes(d))).join('') +
      '</div>' +
      '<div class="fgroup"><span>Režim</span>' + chip('theme', 'light', 'Světlý', f.theme === 'light') + chip('theme', 'dark', 'Tmavý', f.theme === 'dark') + chip('theme', 'both', 'Oba', f.theme === 'both') + '</div>' +
      '<div class="fgroup">' + chip('onlyCommented', '1', 'Jen s komentáři', f.onlyCommented) + '</div>' +
      '<div class="fgroup"><input type="search" id="q" placeholder="Hledat obrazovku, route…" value="' + esc(f.q) + '"></div>';
  } else {
    html +=
      '<div class="fgroup"><span>Stav</span>' +
      ['open', 'fixed', 'wontfix', 'all'].map((s) => chip('status', s, s === 'all' ? 'Vše' : STATUS_NAME[s], f.status === s, state.comments.filter((c) => s === 'all' || c.status === s).length)).join('') +
      '</div>';
  }
  $('#filters').innerHTML = html;
  const st = f.status === 'all' ? 'all' : f.status;
  $('#export-md').href = '/screenreview/api/export?status=' + (state.view === 'comments' ? st : 'open');
  $('#export-json').href = '/screenreview/api/export?format=json&status=' + (state.view === 'comments' ? st : 'open');
}
$('#filters').addEventListener('click', (e) => {
  const b = e.target.closest('[data-f]');
  if (!b) return;
  const { f: group, v } = b.dataset;
  const f = state.f;
  if (group === 'devices') {
    const all = DEVICES.map(([d]) => d).filter((d) => state.shots.some((s) => s.device === d));
    const on = f.devices.length ? f.devices : all;
    // The first click shows only that device; then clicks add or remove.
    if (!f.devices.length) f.devices = [v];
    else f.devices = on.includes(v) ? on.filter((d) => d !== v) : [...on, v];
    if (!f.devices.length || f.devices.length === all.length) f.devices = [];
  } else if (group === 'onlyCommented') f.onlyCommented = !f.onlyCommented;
  else f[group] = v;
  savePrefs();
  render();
});
$('#filters').addEventListener('input', (e) => {
  if (e.target.id !== 'q') return;
  state.f.q = e.target.value;
  savePrefs();
  renderMain();
});

/* ---------------- shots view ---------------- */

function visibleShots() {
  const f = state.f;
  const q = f.q.trim().toLowerCase();
  return state.shots
    .filter((s) => !f.collection || s.collection === f.collection)
    .filter((s) => !f.devices.length || f.devices.includes(s.device))
    .filter((s) => f.theme === 'both' || s.theme === f.theme)
    .filter((s) => !q || [s.title, s.screen, s.route, s.group].join(' ').toLowerCase().includes(q))
    .filter((s) => !f.onlyCommented || commentsOf(s.key).length);
}
const deviceIndex = (d) => DEVICES.findIndex(([x]) => x === d);
function renderShots() {
  const list = visibleShots();
  if (!state.shots.length) {
    return (
      '<p class="empty">Zatím tu nejsou žádné snímky. Nafoť je skriptem <code>node scripts/screenreview-capture.mjs</code> ' +
      '(viz <code>docs/screenreview.md</code>).</p>'
    );
  }
  if (!list.length) return '<p class="empty">Filtrům nic neodpovídá.</p>';
  const byCollection = new Map();
  for (const s of list) {
    if (!byCollection.has(s.collection)) byCollection.set(s.collection, new Map());
    const screens = byCollection.get(s.collection);
    if (!screens.has(s.screen)) screens.set(s.screen, []);
    screens.get(s.screen).push(s);
  }
  const ordered = [];
  let html = '';
  for (const col of [...byCollection.keys()].sort((a, b) => COLLECTION_ORDER.indexOf(a) - COLLECTION_ORDER.indexOf(b))) {
    const screens = [...byCollection.get(col).entries()].sort((a, b) => (a[1][0].order || 0) - (b[1][0].order || 0) || a[0].localeCompare(b[0]));
    html += '<h2 class="coll">' + esc(collectionName(col)) + ' <small>' + screens.length + ' obrazovek</small></h2>';
    for (const [, group] of screens) {
      group.sort((a, b) => deviceIndex(a.device) - deviceIndex(b.device) || a.theme.localeCompare(b.theme) * -1);
      const s0 = group[0];
      html +=
        '<section class="screen"><h3>' + esc(s0.title) + ' <code>' + esc(s0.route) + '</code></h3><div class="strip">' +
        group
          .map((s) => {
            ordered.push(s);
            const n = openOf(s.key);
            const done = commentsOf(s.key).length - n;
            const p = problems(s);
            const flags =
              (n ? '<b title="Otevřené komentáře">' + n + '</b>' : '') +
              (done && !n ? '<b class="done" title="Vyřešené komentáře">✓' + done + '</b>' : '') +
              (p ? '<b class="warn" title="Rozbitý layout nebo chyby v konzoli">!</b>' : '');
            const cap = esc(DEVICE_NAME[s.device] + (s.theme === 'dark' ? ' · tmavý' : ''));
            if (s.failed)
              return '<button class="thumb failed" data-key="' + esc(s.key) + '">Snímek selhal<br>' + esc(s.failed.slice(0, 80)) + '<span class="cap">' + cap + '</span></button>';
            return (
              '<button class="thumb ' + esc(s.device) + '" data-key="' + esc(s.key) + '"><span class="flags">' + flags + '</span>' +
              '<img loading="lazy" src="' + img(s) + '" alt=""><span class="cap">' + cap + '</span></button>'
            );
          })
          .join('') +
        '</div></section>';
    }
  }
  state.list = ordered;
  return html;
}

/* ---------------- comments view ---------------- */

function renderCommentList() {
  const f = state.f;
  const list = state.comments.filter((c) => f.status === 'all' || c.status === f.status).sort((a, b) => b.created.localeCompare(a.created));
  if (!list.length) return '<p class="empty">Žádné komentáře v tomto stavu.</p>';
  const byKey = new Map(state.shots.map((s) => [s.key, s]));
  state.list = [];
  return (
    '<div class="clist">' +
    list
      .map((c) => {
        const s = byKey.get(c.key);
        if (s && !state.list.includes(s)) state.list.push(s);
        const [col, screen, device, theme] = c.key.split('/');
        const pic = c.run && c.file ? '/screenreview/img/' + encodeURIComponent(c.run) + '/' + c.file : s ? img(s) : '';
        return (
          '<article class="citem">' + (pic ? '<img src="' + pic + '" alt="" data-key="' + esc(c.key) + '">' : '<span></span>') +
          '<div><div class="meta"><span class="st ' + c.status + '">' + STATUS_NAME[c.status] + '</span> ' +
          esc((c.collectionName || col) + ' · ' + (c.title || screen) + ' · ' + (DEVICE_NAME[device] || device) + (theme === 'dark' ? ' · tmavý' : '')) +
          ' · ' + esc(c.author) + ', ' + esc(fmtTime(c.created)) + ' · <code>' + esc(c.id) + '</code></div>' +
          '<p>' + esc(c.text) + '</p>' + (c.note ? '<div class="meta">Poznámka: ' + esc(c.note) + '</div>' : '') +
          '<div class="actions">' + statusButtons(c) + (s ? '<button class="btn" data-open="' + esc(c.key) + '">Otevřít snímek</button>' : '') + '</div></div></article>'
        );
      })
      .join('') +
    '</div>'
  );
}
function statusButtons(c) {
  return Object.entries(STATUS_NAME)
    .filter(([s]) => s !== c.status)
    .map(([s, name]) => '<button class="btn" data-status="' + s + '" data-id="' + esc(c.id) + '">' + (s === 'open' ? 'Znovu otevřít' : name[0].toUpperCase() + name.slice(1)) + '</button>')
    .join('');
}

/* ---------------- detail ---------------- */

function siblings(s) {
  return state.shots
    .filter((x) => x.collection === s.collection && x.screen === s.screen)
    .sort((a, b) => deviceIndex(a.device) - deviceIndex(b.device) || b.theme.localeCompare(a.theme));
}
function renderDetail() {
  const s = state.current;
  const d = $('#detail');
  if (!s) return d.open && d.close();
  const list = commentsOf(s.key).sort((a, b) => a.created.localeCompare(b.created));
  const f = s.facts || {};
  const errs = f.errors || [];
  const facts = [
    f.pageOverflowX ? '<div class="bad">Stránka přetéká do strany (horizontální scroll).</div>' : '',
    f.wide?.length ? '<div class="bad">Mimo obrazovku: ' + esc(f.wide.join(', ')) + '</div>' : '',
    errs.length
      ? '<details><summary class="bad">Chyby při načtení: ' + errs.length + '</summary>' + errs.slice(0, 30).map((x) => '<div>' + esc(x) + '</div>').join('') + '</details>'
      : '',
    f.small?.length ? '<details><summary>Malé dotykové cíle: ' + f.small.length + '</summary>' + esc(f.small.join(', ')) + '</details>' : '',
    f.readyMs != null ? '<div>Načtení: ' + f.readyMs + ' ms</div>' : '',
  ].join('');
  const at = state.list.indexOf(s);
  d.innerHTML =
    '<div class="dwrap"><div class="dimg">' +
    (s.failed ? '<p class="empty">Snímek selhal: ' + esc(s.failed) + (s.lastSuccess ? ' · Poslední úspěch ' + esc(s.lastSuccess.created) : '') + '</p>' : '<img src="' + img(s) + '" alt="">') +
    '</div><aside class="dside"><div class="dhead"><h2>' + esc(s.title) + '</h2>' +
    '<div class="meta">' + esc(s.collectionName) + ' · ' + esc(DEVICE_NAME[s.device]) + (s.width ? ' ' + s.width + '×' + s.height : '') + ' · ' + (s.theme === 'dark' ? 'tmavý' : 'světlý') +
    '<br>Route <code>' + esc(s.route) + '</code><br>Sada ' + esc(s.run) + ', ' + esc(fmtTime(s.capturedAt)) + '</div>' +
    '<div class="drow">' +
    siblings(s).map((x) => chipShot(x, x === s)).join('') +
    '</div></div><div class="dbody">' + (facts ? '<div class="facts">' + facts + '</div>' : '') +
    (list.length
      ? list
          .map(
            (c) =>
              '<div class="comment ' + c.status + '"><div class="meta"><span class="st ' + c.status + '">' + STATUS_NAME[c.status] + '</span>' + esc(c.author) + ' · ' + esc(fmtTime(c.created)) +
              (c.run && c.run !== s.run ? ' <span class="older">ke starší sadě ' + esc(c.run) + '</span>' : '') +
              '</div><p>' + esc(c.text) + '</p>' + (c.note ? '<div class="meta">Poznámka: ' + esc(c.note) + '</div>' : '') +
              '<div class="actions">' + statusButtons(c) + '<button class="btn" data-del="' + esc(c.id) + '">Smazat</button></div></div>',
          )
          .join('')
      : '<p class="meta" style="color:var(--muted)">Bez komentářů.</p>') +
    '<form class="new" id="new-comment"><textarea name="text" placeholder="Co je potřeba opravit nebo zlepšit…" required></textarea>' +
    '<div class="actions"><span class="hint">⌘/Ctrl+Enter uloží · ←/→ další snímek · Esc zavře</span><button class="btn primary">Přidat komentář</button></div></form>' +
    '</div><div class="dnav"><button class="btn" data-move="-1"' + (at <= 0 ? ' disabled' : '') + '>← Předchozí</button>' +
    '<button class="btn" data-move="1"' + (at < 0 || at >= state.list.length - 1 ? ' disabled' : '') + '>Další →</button>' +
    '<button class="btn" data-close>Zavřít</button></div></aside></div>';
  if (!d.open) d.showModal();
}
const chipShot = (x, on) =>
  '<button class="chip' + (on ? ' on' : '') + '" data-key="' + esc(x.key) + '">' + esc(DEVICE_NAME[x.device] + (x.theme === 'dark' ? ' ☾' : '')) + (openOf(x.key) ? '<small>' + openOf(x.key) + '</small>' : '') + '</button>';

function openShot(key) {
  const s = state.shots.find((x) => x.key === key);
  if (!s) return;
  state.current = s;
  history.replaceState(null, '', '#shot=' + encodeURIComponent(key));
  renderDetail();
}
function closeShot() {
  state.current = null;
  history.replaceState(null, '', location.pathname + location.search);
  const d = $('#detail');
  if (d.open) d.close();
}
function move(step) {
  const at = state.list.indexOf(state.current);
  const next = state.list[at + step];
  if (next) openShot(next.key);
}

async function setStatus(id, status) {
  const c = await api('comments/' + id, { method: 'POST', body: { status } });
  Object.assign(state.comments.find((x) => x.id === id), c);
  afterChange();
}
function afterChange() {
  $('#open-count').textContent = state.comments.filter((c) => c.status === 'open').length || '';
  if (state.current) renderDetail();
  renderMain();
  renderFilters();
}

document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-key],[data-status],[data-del],[data-move],[data-close],[data-open],.dimg img,[data-view]');
  if (!t) return;
  try {
    if (t.matches('[data-view]')) {
      state.view = t.dataset.view;
      document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('on', b === t));
      render();
    } else if (t.matches('.dimg img')) t.parentElement.classList.toggle('zoom');
    else if (t.dataset.status) await setStatus(t.dataset.id, t.dataset.status);
    else if (t.dataset.del) {
      if (!confirm('Smazat komentář?')) return;
      await api('comments/' + t.dataset.del + '/delete', { method: 'POST', body: {} });
      state.comments = state.comments.filter((c) => c.id !== t.dataset.del);
      afterChange();
    } else if (t.dataset.move) move(Number(t.dataset.move));
    else if (t.matches('[data-close]')) closeShot();
    else if (t.dataset.open) openShot(t.dataset.open);
    else if (t.dataset.key) openShot(t.dataset.key);
  } catch (err) {
    alert('Nepovedlo se: ' + err.message);
  }
});
document.addEventListener('submit', async (e) => {
  if (e.target.id !== 'new-comment') return;
  e.preventDefault();
  const text = e.target.text.value.trim();
  if (!text || !state.current) return;
  const button = e.target.querySelector('button');
  button.disabled = true;
  try {
    const c = await api('comments', { method: 'POST', body: { key: state.current.key, run: state.current.run, text } });
    state.comments.push(c);
    afterChange();
    $('#new-comment textarea')?.focus();
  } catch (err) {
    alert('Komentář se neuložil: ' + err.message);
    button.disabled = false;
  }
});
document.addEventListener('keydown', (e) => {
  if (!state.current) return;
  const typing = e.target.matches('textarea, input');
  if (typing && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    $('#new-comment').requestSubmit();
  } else if (!typing && e.key === 'ArrowRight') move(1);
  else if (!typing && e.key === 'ArrowLeft') move(-1);
});
$('#detail').addEventListener('close', () => state.current && closeShot());
$('#run').addEventListener('change', async (e) => {
  state.run = e.target.value;
  await loadShots();
  render();
});

/* ---------------- main ---------------- */

function renderMain() {
  $('#main').innerHTML = state.view === 'shots' ? renderShots() : renderCommentList();
  $('#main').setAttribute('aria-busy', 'false');
}
function render() {
  renderFilters();
  renderMain();
}

(async () => {
  try {
    await Promise.all([loadRuns(), loadShots(), loadComments()]);
    render();
    const m = /^#shot=(.+)$/.exec(location.hash);
    if (m) openShot(decodeURIComponent(m[1]));
  } catch (err) {
    $('#main').innerHTML = '<p class="empty">Nepodařilo se načíst: ' + esc(err.message) + '</p>';
  }
})();
