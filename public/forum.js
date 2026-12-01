// Fórum (server/forum.mjs): one main forum per topic (card games, coins, LEGO…), opened by
// Rarityfolio's welcome thread. #forum lists the threads of the active collection's topic, with a
// topic picker, full-text search and an optional region; #forum-thread shows a thread with its
// replies. Members write; everyone reads. Report and block come from v2-safety.js (⋯).
import { state, t, e, api, href, anchor, action, icon, pageHead, empty, field, input, select, toast, message, date, route } from './ui.js';
import { activeSpace } from './collections.js';
import { safetyMenu } from './v2-safety.js';

const REGION_NAMES = () => ({
  eu: t('Evropa', 'Europe'), 'cz-sk': t('Česko a Slovensko', 'Czechia and Slovakia'), 'de-at-ch': t('Německo, Rakousko, Švýcarsko', 'Germany, Austria, Switzerland'),
  'uk-ie': t('Británie a Irsko', 'UK and Ireland'), 'fr-be': t('Francie a Belgie', 'France and Belgium'), 'es-pt': t('Španělsko a Portugalsko', 'Spain and Portugal'),
  it: t('Itálie', 'Italy'), pl: t('Polsko', 'Poland'), nordic: t('Severské země', 'Nordics'), 'us-ca': t('USA a Kanada', 'USA and Canada'),
  latam: t('Latinská Amerika', 'Latin America'), jp: t('Japonsko', 'Japan'), asia: t('Asie', 'Asia'), oceania: t('Austrálie a Oceánie', 'Australia and Oceania'), other: t('Jinde', 'Elsewhere'),
});
// Topic names and Rarityfolio's opening post in every app language (the server sends cs/en only).
const TOPIC_NAMES = () => ({
  pokemon: 'Pokémon', mtg: 'Magic: The Gathering', ygo: 'Yu-Gi-Oh!', op: 'One Piece Card Game', lego: 'LEGO',
  coins: t('Mince', 'Coins'), figures: t('Hračky a figurky', 'Toys and figures'), cars: t('Modely aut', 'Model cars'), music: t('Hudba', 'Music'),
  books: t('Knihy a komiksy', 'Books and comics'), games: t('Videohry', 'Video games'), pins: t('Odznaky', 'Pins'), postcards: t('Pohlednice', 'Postcards'),
  sports: t('Sportovní karty', 'Sports cards'), stickers: t('Samolepky', 'Stickers'), watches: t('Hodinky', 'Watches'), art: t('Umění a starožitnosti', 'Art and antiques'),
  cameras: t('Fotoaparáty', 'Cameras'), drinks: t('Lahve a nápoje', 'Bottles and drinks'), general: t('Obecná diskuse', 'General'),
});
const topicName = (k, fallback) => TOPIC_NAMES()[k] || fallback || k;
const seedTitle = (topic) => topicName(topic) + ' · ' + t('Vítejte ve fóru', 'Welcome to the forum');
const seedBody = () =>
  t(
    'Tohle je hlavní fórum tohoto tématu. Ptejte se, ukazujte úlovky, raďte s určením a cenou. Vlákno můžete označit regionem, ať ho najdou sběratelé z okolí. Buďte k sobě slušní: obchody a výměny patří do Marketu, nevhodné příspěvky nahlaste přes ⋯.',
    'This is the main forum for this topic. Ask questions, show your finds, help with identification and prices. Mark a thread with a region so collectors near you find it. Be kind: trades and sales belong in the Market; report anything inappropriate through ⋯.',
  );
const lang = () => (state.lang === 'cs' ? 'cs' : 'en');

/** The forum that fits the open collection: its game, coins, its preset, else General. */
export function topicOfSpace(s = activeSpace(), topics = []) {
  const keys = topics.map((x) => x.key);
  const k = s.kind === 'pokemon' || s.kind === 'tcg' ? s.key : s.kind === 'coins' ? 'coins' : s.preset;
  return keys.length && !keys.includes(k) ? 'general' : k || 'general';
}
const regionSelect = (value, placeholder) =>
  select('region', Object.entries(REGION_NAMES()), value || '', placeholder, t('Region', 'Region'));
const ago = (iso) => (iso ? date(iso.replace(' ', 'T') + (iso.endsWith('Z') ? '' : 'Z')) : '');
const text = (s) => e(s).replace(/\n/g, '<br>');
const by = (a) => (a.team ? '<b class="forum-team">' + icon('sparkles', 14) + ' Rarityfolio</b>' : a.handle ? anchor('collector', { handle: a.handle }, '@' + e(a.handle)) : '<span class="muted">' + t('smazaný účet', 'deleted account') + '</span>');

/** #forum?topic=&region=&q= */
export async function forumView(q) {
  const { topics } = await api('v2/forum/topics?lang=' + lang());
  const topic = q.topic || topicOfSpace(activeSpace(), topics);
  const params = new URLSearchParams({ topic, lang: lang(), page: String(Math.max(0, Math.trunc(Number(q.page)||0))), ...(q.region ? { region: q.region } : {}) });
  const [list, found] = await Promise.all([
    api('v2/forum?' + params),
    q.q ? api('v2/forum/search?' + new URLSearchParams({ q: q.q, topic, lang: lang(), ...(q.region ? { region: q.region } : {}) })) : null,
  ]);
  const names = REGION_NAMES();
  const picker =
    '<form class="forum-bar" data-form="forum-filter">' +
    select('topic', topics.map((x) => [x.key, topicName(x.key, x.name) + (x.threads ? ' · ' + x.threads : '')]), topic, '', t('Téma', 'Topic')) +
    regionSelect(q.region, t('Všechny regiony', 'All regions')) +
    '<input class="input" type="search" name="q" value="' + e(q.q || '') + '" placeholder="' + e(t('Hledat ve fóru', 'Search the forum')) + '" aria-label="' + e(t('Hledat ve fóru', 'Search the forum')) + '">' +
    '<button class="btn btn-ghost" type="submit">' + icon('search', 18) + '<span>' + t('Hledat', 'Search') + '</span></button></form>';
  const row = (x) =>
    anchor('forum-thread', { id: x.id }, '<span class="row-main"><span class="row-title">' + (x.pinned ? icon('star', 14) + ' ' : '') + e(x.pinned ? seedTitle(x.topic) : x.title) + (x.locked ? ' ' + icon('lock', 14) : '') + '</span>' +
      '<span class="row-sub">' + (x.author.team ? 'Rarityfolio' : '@' + e(x.author.handle || '—')) + ' · ' + ago(x.last) + (x.region ? ' · ' + e(names[x.region] || x.region) : '') + '</span></span>' +
      '<span class="row-end"><span class="pill">' + icon('chat', 14) + ' ' + x.replies + '</span></span>', 'row');
  const hits = found
    ? '<section class="panel"><div class="panel-head"><h2>' + t('Výsledky hledání', 'Search results') + '</h2></div>' +
      (found.hits.length
        ? '<div class="list">' + found.hits.map((h) => anchor('forum-thread', { id: h.thread, ...(h.post ? { post: h.post } : {}) }, '<span class="row-main"><span class="row-title">' + e(h.title) + '</span><span class="row-sub forum-snip">' + e(h.snippet).replace(/«/g, '<mark>').replace(/»/g, '</mark>') + '</span></span>', 'row')).join('') + '</div>'
        : '<p class="muted">' + t('Nic jsme nenašli. Zkus jiné slovo nebo všechny regiony.', 'Nothing found. Try another word or all regions.') + '</p>') +
      '</section>'
    : '';
  return (
    pageHead({
      title: t('Fórum', 'Forum') + ' · ' + topicName(topic, list.name),
      sub: e(t('Jedno hlavní fórum pro každé téma. Ptej se, raď a ukazuj úlovky.', 'One main forum per topic. Ask, help and show your finds.')),
      actions: state.user?.member ? anchor('forum-new', { topic }, icon('plus', 18) + '<span>' + t('Nové vlákno', 'New thread') + '</span>', 'btn btn-primary') : '',
    }) +
    picker + hits +
    (list.threads.length ? '<div class="list forum-list">' + list.threads.map(row).join('') + '</div>' : empty(t('Zatím tu nic není', 'Nothing here yet'), t('Založ první vlákno.', 'Start the first thread.'), '', 'chat')) +
    (list.page ? anchor('forum', {...q, topic, page:list.page-1}, t('Novější vlákna','Newer threads'), 'btn btn-ghost') : '') +
    (list.more ? '<p>' + anchor('forum', { ...q, topic, page: (Number(q.page) || 0) + 1 }, t('Starší vlákna', 'Older threads'), 'btn btn-ghost') + '</p>' : '') +
    (state.user?.member ? '' : '<p class="fineprint">' + e(t('Psát mohou přihlášení členové. Číst může každý.', 'Members can write. Everyone can read.')) + '</p>')
  );
}

/** #forum-thread?id=&post= */
export async function threadView(q) {
  const r = await api('v2/forum/thread?' + new URLSearchParams({ id: q.id, lang: lang() }));
  const th = r.thread;
  const names = REGION_NAMES();
  const mod = (kind, id) => (r.admin ? action('forum-mod', icon('eyeoff', 16), 'icon-btn sm', 'data-' + kind + '="' + id + '" data-do="hide" aria-label="' + e(t('Skrýt (moderátor)', 'Hide (moderator)')) + '"') : '');
  const own = (kind, id) => action('forum-remove', icon('trash', 16), 'icon-btn sm', 'data-' + kind + '="' + id + '" aria-label="' + e(t('Smazat můj příspěvek', 'Delete my post')) + '"');
  const post = (p) =>
    '<article class="panel forum-post' + (String(p.id) === String(q.post) ? ' is-target' : '') + '" id="post-' + p.id + '">' +
    '<header class="forum-post-head"><span>' + by(p.author) + '<span class="muted"> · ' + ago(p.created) + (p.edited ? ' · ' + t('upraveno', 'edited') : '') + '</span></span>' +
    '<span class="forum-post-tools">' + (p.mine ? own('post', p.id) : safetyMenu({ user: p.author.id, handle: p.author.handle, kind: 'forum_post', ref: String(p.id), cls: 'icon-btn sm ghost' })) + mod('post', p.id) + '</span></header>' +
    '<div class="forum-body">' + text(p.body) + '</div></article>';
  return (
    pageHead({
      title: th.pinned ? seedTitle(th.topic) : th.title,
      back: ['forum', { topic: th.topic }, t('Fórum', 'Forum') + ' · ' + topicName(th.topic, r.name)],
      sub: by(th.author) + ' · ' + ago(th.created) + (th.region ? ' · ' + e(names[th.region] || th.region) : '') + (th.locked ? ' · ' + icon('lock', 14) + ' ' + t('uzamčeno', 'locked') : ''),
    }) +
    '<article class="panel forum-post forum-first"><header class="forum-post-head forum-first-head"><span class="forum-post-tools">' +
    (th.mine ? own('thread', th.id) : th.author.team ? '' : safetyMenu({ user: th.author.id, handle: th.author.handle, kind: 'forum_thread', ref: String(th.id), cls: 'icon-btn sm ghost' })) +
    (r.admin && !th.pinned ? action('forum-mod', icon(th.locked ? 'eye' : 'lock', 16), 'icon-btn sm', 'data-thread="' + th.id + '" data-do="' + (th.locked ? 'unlock' : 'lock') + '" aria-label="' + e(th.locked ? t('Odemknout', 'Unlock') : t('Uzamknout', 'Lock')) + '"') + mod('thread', th.id) : '') +
    '</span></header><div class="forum-body">' + text(th.pinned ? seedBody() : th.body) + '</div></article>' +
    '<h2 class="forum-count">' + t('Odpovědi', 'Replies') + ': ' + r.posts.length + '</h2>' +
    r.posts.map(post).join('') +
    (th.locked
      ? '<p class="muted">' + t('Vlákno je uzamčené.', 'This thread is locked.') + '</p>'
      : state.user?.member
        ? '<form class="panel form-grid" data-form="forum-reply"><input type="hidden" name="thread" value="' + th.id + '">' +
          '<label class="field"><span class="field-label">' + t('Odpovědět', 'Reply') + '</span><textarea class="input forum-text" name="body" rows="4" maxlength="8000" required></textarea></label>' +
          '<p class="form-error" role="alert"></p><div class="form-actions"><button class="btn btn-primary" type="submit">' + icon('check', 18) + '<span>' + t('Odeslat', 'Send') + '</span></button></div></form>'
        : '<p class="fineprint">' + anchor('profile', {}, t('Přihlas se a odpověz', 'Sign in to reply')) + '</p>')
  );
}

/** #forum-new?topic= */
export async function newThreadView(q) {
  const { topics } = await api('v2/forum/topics?lang=' + lang());
  const topic = q.topic || topicOfSpace(activeSpace(), topics);
  return (
    pageHead({ title: t('Nové vlákno', 'New thread'), back: ['forum', { topic }, t('Fórum', 'Forum')] }) +
    '<form class="panel form-grid" data-form="forum-thread">' +
    '<div class="c-pair">' + field(t('Téma', 'Topic'), select('topic', topics.map((x) => [x.key, topicName(x.key, x.name)]), topic, '', t('Téma', 'Topic'))) +
    field(t('Region (nepovinné)', 'Region (optional)'), regionSelect('', t('Bez regionu', 'No region'))) + '</div>' +
    field(t('Nadpis', 'Title'), input('title', 'text', 'maxlength="140" required')) +
    '<label class="field"><span class="field-label">' + t('Text', 'Text') + '</span><textarea class="input forum-text" name="body" rows="8" maxlength="8000" required></textarea></label>' +
    '<p class="fineprint">' + e(t('Obchody a výměny patří do Marketu. Nesdílej osobní údaje.', 'Trades and sales belong in the Market. Do not share personal data.')) + '</p>' +
    '<p class="form-error" role="alert"></p><div class="form-actions"><button class="btn btn-primary" type="submit">' + icon('check', 18) + '<span>' + t('Založit vlákno', 'Start the thread') + '</span></button></div></form>'
  );
}

const fail = (form, err) => {
  const out = form.querySelector('.form-error');
  if (out) out.textContent = message(err);
  else throw err;
};
export const forumForms = {
  'forum-filter': (b) => {
    location.hash = href('forum', { topic: b.topic, region: b.region || undefined, q: (b.q || '').trim() || undefined });
  },
  'forum-thread': async (b, form) => {
    try {
      const r = await api('v2/forum/thread', { topic: b.topic, region: b.region || null, title: b.title, body: b.body });
      location.hash = href('forum-thread', { id: r.id });
    } catch (err) {
      fail(form, err);
    }
  },
  'forum-reply': async (b, form, app) => {
    try {
      const r = await api('v2/forum/reply', { thread: Number(b.thread), body: b.body });
      location.hash = href('forum-thread', { id: r.thread, post: r.id });
      await app?.render?.(true);
    } catch (err) {
      fail(form, err);
    }
  },
};
export const forumActions = {
  'forum-remove': async (btn, app) => {
    if (!confirm(t('Smazat příspěvek?', 'Delete the post?'))) return;
    const d = btn.dataset;
    await api('v2/forum/edit', { ...(d.post ? { post: Number(d.post) } : { thread: Number(d.thread) }), remove: true });
    toast(t('Smazáno', 'Deleted'));
    if (d.thread) location.hash = href('forum', {});
    else await app.render(true);
  },
  'forum-mod': async (btn, app) => {
    const d = btn.dataset;
    await api('v2/forum/moderate', { ...(d.post ? { post: Number(d.post) } : { thread: Number(d.thread) }), action: d.do });
    toast(t('Hotovo', 'Done'));
    if (d.thread && d.do === 'hide') location.hash = href('forum', {});
    else await app.render(true);
  },
};
/** Scrolls to the reply a search hit or a new reply points at. */
export function mountForum(main) {
  const id = route().q.post;
  if (id) main.querySelector('#post-' + CSS.escape(id))?.scrollIntoView({ block: 'center' });
}
