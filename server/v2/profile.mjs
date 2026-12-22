// Public collector profile: one stable page per member at /u/<handle> (guests have none).
// It shows who the collector is (bio, collecting since, trading record), their collection in
// numbers, the most valuable copies, what they offer and look for (with what matches the viewer)
// and the binders they chose for the showcase.
//
// Privacy: the master switch stays users.visible ("public profile"). A private member's page
// shows only the handle, the join date and the trading record. On a public profile the owner
// decides per section (user_profiles; defaults below): statistics, the showcase of up to five
// cards (profile_highlights; until the owner picks, the five most valuable copies) and the
// collection value, which is hidden until switched on. Notes, copy photos, purchase prices, certificates and
// guests never appear. The owner always sees the full page with a note when it is private.
import { env } from '../env.mjs';
import { readFileSync } from 'node:fs';
import { one, all, run, str, int, fail, root, quantity } from '../db.mjs';
import { register } from './routes.mjs';
import { trustOf, reviewsOf } from './trust.mjs';
import { free, refValue } from './trades.mjs';
import { withTerms, sealedOffers } from './offer-terms.mjs';
import { convert } from './value.mjs';
import { valueNow } from '../portfolio.mjs';
import { traitIndex, speciesList } from './traits.mjs';
import { hiddenFor, blockedBy } from './safety.mjs';
import { cleanText } from '../text-filter.mjs';

export const HANDLE = /^[\p{L}\p{N}_.-]{3,40}$/u;
/** Sections of a public profile when the owner has not chosen yet. */
export const DEFAULTS = Object.freeze({ stats: true, top: true, value: false });
const SECTIONS = Object.keys(DEFAULTS);
const TOP = 5; // cards in the showcase
const LISTED = 200;
export const profilePath = (handle) => '/u/' + encodeURIComponent(handle);

const member = (handle) =>
  HANDLE.test(handle || '')
    ? one('SELECT id,handle,visible,lang,created FROM users WHERE handle=? AND password IS NOT NULL', handle)
    : null;

export function settingsOf(user) {
  const r = one('SELECT bio,since_year,show_stats,show_top,show_value FROM user_profiles WHERE user_id=?', user);
  return {
    bio: r?.bio || '',
    since: r?.since_year ?? null,
    stats: r ? !!r.show_stats : DEFAULTS.stats,
    top: r ? !!r.show_top : DEFAULTS.top,
    value: r ? !!r.show_value : DEFAULTS.value,
  };
}

/** Catalogue facts for printings (name, set, number, rarity, art). */
function printInfo(ids) {
  if (!ids.length) return new Map();
  return new Map(
    all(
      `SELECT p.id printing,p.variant,p.edition,c.id card_id,c.name,c.number,c.rarity,c.image,s.code,s.name set_name
       FROM printings p JOIN illustrated_cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id
       WHERE p.id IN (SELECT value FROM json_each(?))`,
      JSON.stringify([...new Set(ids)]),
    ).map((r) => [r.printing, r]),
  );
}
const withInfo = (rows) => {
  const map = printInfo(rows.map((r) => r.printing));
  return rows.filter((r) => map.has(r.printing)).map((r) => ({ ...map.get(r.printing), ...r }));
};

/** Collection in numbers, matching the owner's own overview (card_holdings). */
export function collectionStats(user) {
  const totals = one(
    'SELECT coalesce(sum(qty),0) copies,count(DISTINCT card_id) cards,count(DISTINCT printing_id) printings FROM card_holdings WHERE user_id=? AND lang_hidden(card_id)=0',
    user,
  );
  const sets = all(
    `WITH mine AS (SELECT DISTINCT card_id FROM card_holdings WHERE user_id=? AND lang_hidden(card_id)=0),
     per AS (SELECT c.set_id,count(*) owned FROM mine m JOIN cards c ON c.id=m.card_id GROUP BY c.set_id)
     SELECT per.set_id id,s.code,s.name,s.released,per.owned,(SELECT count(*) FROM cards x WHERE x.set_id=per.set_id) total
     FROM per JOIN sets s ON s.id=per.set_id`,
    user,
  );
  const owned = all('SELECT DISTINCT card_id FROM card_holdings WHERE user_id=?', user).map((r) => r.card_id);
  const { dexOf } = traitIndex();
  const perDex = new Map();
  for (const c of owned) for (const d of dexOf.get(c) || []) perDex.set(d, (perDex.get(d) || 0) + 1);
  let fav = null;
  for (const [dex, n] of perDex) if (!fav || n > fav.cards || (n === fav.cards && dex < fav.dex)) fav = { dex, cards: n };
  if (fav) fav.name = speciesList().find((s) => s.dex === fav.dex)?.name || '#' + fav.dex;
  const bySize = [...sets].sort((a, b) => b.owned - a.owned || b.owned / b.total - a.owned / a.total || String(b.released).localeCompare(String(a.released)));
  const oldest = sets.filter((s) => s.released).sort((a, b) => a.released.localeCompare(b.released))[0] || null;
  const pick = (s) => s && { id: s.id, code: s.code, name: s.name, released: s.released, owned: s.owned, total: s.total };
  return {
    copies: totals.copies,
    cards: totals.cards,
    printings: totals.printings,
    sets: sets.length,
    complete: sets.filter((s) => s.total && s.owned >= s.total).length,
    species: perDex.size,
    favourite: fav,
    topSet: pick(bySize[0]),
    oldest: pick(oldest),
    graded: one('SELECT count(*) n FROM grades WHERE user_id=?', user).n,
    sealed: one('SELECT coalesce(sum(qty),0) n FROM sealed_items WHERE user_id=?', user).n,
    japanese: one("SELECT coalesce(sum(qty),0) n FROM holdings WHERE user_id=? AND printing_id LIKE 'ja-%'", user).n,
  };
}

/** Most valuable owned printings by today's reference (TCGplayer USD first, then Cardmarket EUR), in CZK. */
export function topCards(user, limit = TOP) {
  const rows = all(
    `WITH held AS (SELECT printing_id,sum(qty) qty FROM holdings WHERE user_id=? AND lang_hidden(printing_id)=0 GROUP BY printing_id),
     ranked AS (SELECT p.printing_id,p.amount,p.currency,
       row_number() OVER (PARTITION BY p.printing_id ORDER BY p.currency='USD' DESC,p.observed DESC,p.id DESC) r
       FROM prices p JOIN held h ON h.printing_id=p.printing_id WHERE p.currency IN ('USD','EUR'))
     SELECT h.printing_id printing,h.qty,r.amount,r.currency FROM held h JOIN ranked r ON r.printing_id=h.printing_id AND r.r=1`,
    user,
  )
    .map((r) => ({ printing: r.printing, qty: r.qty, value: convert(r.amount, r.currency, 'CZK') }))
    .filter((r) => r.value != null)
    .sort((a, b) => b.value - a.value || a.printing.localeCompare(b.printing))
    .slice(0, limit)
    .map((r) => ({ ...r, value: Math.round(r.value) }));
  return withInfo(rows);
}

/** Printings the owner picked for the showcase, or null while the five most valuable are shown. */
function chosenOf(user) {
  const r = one('SELECT cards FROM profile_highlights WHERE user_id=?', user);
  return r ? JSON.parse(r.cards) : null;
}
/** The showcase: the owner's picks in their order (only cards still owned), else the top five. */
export function highlights(user) {
  const chosen = chosenOf(user);
  if (!chosen) return { custom: false, cards: topCards(user) };
  const rows = chosen.filter((p) => quantity(user, p) > 0).map((p) => ({ printing: p, qty: quantity(user, p), value: refValue(p) }));
  return { custom: true, cards: withInfo(rows) };
}
/** The owner's own cards for the showcase picker: by name, number or set code, else the most valuable. */
export function ownCards(user, q) {
  const term = String(q || '').trim().slice(0, 60);
  if (term.length < 2) return topCards(user, 24);
  const rows = all(
    `SELECT h.printing_id printing,sum(h.qty) qty FROM holdings h JOIN printings p ON p.id=h.printing_id JOIN cards c ON c.id=p.card_id
     JOIN sets s ON s.id=c.set_id WHERE h.user_id=? AND (instr(lower(c.name),lower(?))>0 OR ltrim(c.number,'0')=ltrim(?,'0') OR lower(s.code)=lower(?))
     GROUP BY h.printing_id LIMIT 40`,
    user,
    term,
    term,
    term,
  ).map((r) => ({ ...r, value: refValue(r.printing) }));
  return withInfo(rows).sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.name.localeCompare(b.name));
}

export function collectionValue(user) {
  const v = valueNow(user);
  const czk = convert(v.usd, 'USD', 'CZK');
  return { amount: Math.round(czk ?? v.usd), currency: czk == null ? 'USD' : 'CZK', priced: v.priced, copies: v.copies };
}

function since(user, s, created) {
  if (s.since) return { year: s.since, from: 'owner', joined: created };
  const first = one('SELECT min(acquired) d FROM copies WHERE user_id=? AND removed IS NULL AND acquired IS NOT NULL', user)?.d;
  return { year: first ? Number(first.slice(0, 4)) : null, from: first ? 'copies' : null, joined: created };
}

function showcaseOf(user) {
  return all('SELECT a.id,a.name FROM album_showcase s JOIN albums a ON a.id=s.album_id WHERE s.user_id=? ORDER BY a.id', user).map((a) => ({
    ...a,
    cards: all(
      `SELECT c.id,c.name,c.number,c.image,c.rarity,s.code,sum(h.qty) qty FROM holdings h JOIN printings p ON p.id=h.printing_id
       JOIN illustrated_cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id WHERE h.album_id=? GROUP BY c.id ORDER BY s.released DESC,c.number LIMIT 60`,
      a.id,
    ),
    total: one('SELECT count(DISTINCT p.card_id) n FROM holdings h JOIN printings p ON p.id=h.printing_id WHERE h.album_id=?', a.id).n,
  }));
}

/** Public offers (only what can still be traded) and wants, marked for the viewer. */
function listingsOf(owner, viewer) {
  const theirs = (kind) => all('SELECT printing_id printing,qty FROM listings WHERE user_id=? AND kind=? LIMIT ?', owner, kind, LISTED);
  const looks = viewer && viewer !== owner;
  const myWants = looks
    ? new Set(
        [...all('SELECT printing_id FROM wish_items WHERE user_id=?', viewer), ...all("SELECT printing_id FROM listings WHERE user_id=? AND kind='want'", viewer)].map(
          (r) => r.printing_id,
        ),
      )
    : new Set();
  const offers = withInfo(withTerms(theirs('offer'), owner))
    .map((o) => ({ ...o, qty: Math.min(o.qty, free(owner, o.printing)), value: refValue(o.printing), wanted: myWants.has(o.printing) }))
    .filter((o) => o.qty > 0)
    .sort((a, b) => b.wanted - a.wanted || (b.value || 0) - (a.value || 0));
  const wants = withInfo(theirs('want'))
    .map((w) => ({ ...w, value: refValue(w.printing), have: looks ? Math.max(0, free(viewer, w.printing)) : 0 }))
    .sort((a, b) => (b.have > 0) - (a.have > 0) || (b.value || 0) - (a.value || 0));
  return { offers, wants, sealed: sealedOffers(viewer, { owner, limit: LISTED }), match: looks ? { get: offers.filter((o) => o.wanted).length, give: wants.filter((w) => w.have > 0).length } : null };
}

/**
 * The profile as `viewer` (0 = signed out) sees it. No handle = the viewer's own profile.
 */
const hiddenProfile = (viewer, member) => member.id !== viewer && hiddenFor(viewer).has(member.id);
export function collectorProfile(viewer, handle) {
  const m = handle ? member(String(handle)) : one('SELECT id,handle,visible,lang,created FROM users WHERE id=? AND password IS NOT NULL', viewer);
  if (!m) fail('collector_not_found', 404);
  const self = m.id === viewer;
  // Blocked either way or suspended: the page is gone, except for the blocker, who can unblock.
  if (hiddenProfile(viewer,m)) {
    if (!viewer || !blockedBy(viewer, m.id)) fail('collector_not_found', 404);
    return { id: m.id, handle: m.handle, url: profilePath(m.handle), self: false, blocked: true, public: false, offers: [], wants: [], showcase: [], reviews: [] };
  }
  const open = !!m.visible || self;
  const s = settingsOf(m.id);
  const trust = trustOf(m.id);
  const base = {
    id: m.id,
    handle: m.handle,
    url: profilePath(m.handle),
    self,
    public: !!m.visible,
    joined: trust.since,
    trust: open ? trust : { ...trust, region: null, meetup: null, post: null },
  };
  if (!open) return { ...base, since: { year: null, from: null, joined: trust.since }, bio: '', stats: null, value: null, top: null, offers: [], wants: [], showcase: [], reviews: [], match: null };
  const lists = listingsOf(m.id, viewer);
  const shown = s.top ? highlights(m.id) : null;
  return {
    ...base,
    since: since(m.id, s, trust.since),
    bio: s.bio,
    sections: self ? s : undefined,
    stats: s.stats ? collectionStats(m.id) : null,
    value: s.value ? collectionValue(m.id) : null,
    // Without the value section the showcase carries no prices.
    top: shown ? shown.cards.map((c) => (s.value ? c : { ...c, value: undefined })) : null,
    topChosen: shown ? shown.custom : undefined,
    offers: lists.offers,
    sealed: lists.sealed,
    wants: lists.wants,
    match: m.visible ? lists.match : null,
    showcase: showcaseOf(m.id),
    // Reviews by collectors hidden from the viewer (blocked either way, suspended) are left out.
    reviews: ((h) => reviewsOf(m.id).filter((r) => !h.has(r.author_id)))(hiddenFor(viewer)),
  };
}

/** What the owner edits in Profile. */
export function ownerSettings(user) {
  const u = one('SELECT handle,visible FROM users WHERE id=?', user);
  return {
    handle: u.handle,
    url: profilePath(u.handle),
    visible: !!u.visible,
    ...settingsOf(user),
    highlights: highlights(user),
    showcase: one('SELECT count(*) n FROM album_showcase WHERE user_id=?', user).n,
    region: !!one('SELECT 1 FROM user_regions WHERE user_id=?', user),
    offers: one("SELECT count(*) n FROM listings WHERE user_id=? AND kind='offer'", user).n,
    wants: one("SELECT count(*) n FROM listings WHERE user_id=? AND kind='want'", user).n,
  };
}

export function saveSettings(user, b) {
  const next = settingsOf(user);
  for (const k of SECTIONS) if (k in b) next[k] = !!b[k];
  if ('bio' in b) next.bio = cleanText(str(b.bio ?? '', 200, false).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' '));
  if ('since' in b) next.since = b.since === '' || b.since == null ? null : int(Number(b.since), 1900, new Date().getFullYear());
  if ('highlights' in b) {
    if (b.highlights === null) run('DELETE FROM profile_highlights WHERE user_id=?', user);
    else {
      if (!Array.isArray(b.highlights) || b.highlights.length > TOP) fail('too_many_items');
      const ids = b.highlights.map((x) => str(x, 500));
      if (new Set(ids).size !== ids.length) fail('duplicate_item');
      for (const id of ids) if (!quantity(user, id)) fail('not_owned', 409);
      run(
        'INSERT INTO profile_highlights(user_id,cards) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET cards=excluded.cards,updated=CURRENT_TIMESTAMP',
        user,
        JSON.stringify(ids),
      );
    }
  }
  run(
    `INSERT INTO user_profiles(user_id,bio,since_year,show_stats,show_top,show_value) VALUES(?,?,?,?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET bio=excluded.bio,since_year=excluded.since_year,show_stats=excluded.show_stats,
       show_top=excluded.show_top,show_value=excluded.show_value,updated=CURRENT_TIMESTAMP`,
    user,
    next.bio || null,
    next.since,
    Number(next.stats),
    Number(next.top),
    Number(next.value),
  );
  return ownerSettings(user);
}

/* ---------- /u/<handle>: the app shell with link-preview tags ---------- */
const attr = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function origin(req) {
  const host = String(req?.headers?.host || '');
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return '';
  return (env('HTTPS') === '1' ? 'https://' : 'http://') + host;
}
/** Title, description and image of a member's profile for link previews (public facts only). */
export function previewOf(handle, viewer = 0) {
  const m = member(handle);
  if (!m || (hiddenProfile(viewer,m) && (!viewer || !blockedBy(viewer,m.id)))) return null;
  const cs = m.lang === 'cs';
  const n = (x) => new Intl.NumberFormat(cs ? 'cs' : 'en').format(x);
  const title = '@' + m.handle + ' · Rarityfolio';
  if (!m.visible || hiddenProfile(viewer,m)) return { title, description: cs ? 'Sběratel Pokémon TCG na Rarityfoliu.' : 'Pokémon TCG collector on Rarityfolio.', image: null };
  const s = settingsOf(m.id);
  const parts = [];
  if (s.stats) {
    const st = collectionStats(m.id);
    parts.push(n(st.cards) + (cs ? ' karet' : ' cards'), n(st.sets) + (cs ? ' edic' : ' sets'));
  }
  const offers = one("SELECT count(*) n FROM listings WHERE user_id=? AND kind='offer'", m.id).n;
  const wants = one("SELECT count(*) n FROM listings WHERE user_id=? AND kind='want'", m.id).n;
  if (offers) parts.push((cs ? 'nabízí ' : 'offers ') + n(offers));
  if (wants) parts.push((cs ? 'hledá ' : 'looking for ') + n(wants));
  const lead = s.bio || (cs ? 'Sběratel Pokémon TCG' : 'Pokémon TCG collector');
  const top = s.top ? highlights(m.id).cards[0] : null;
  return { title, description: [lead, ...parts].join(' · '), image: top?.image || null };
}
export function collectorPage(pathname, req, viewer = 0) {
  let html = readFileSync(root + 'public/index.html', 'utf8');
  let handle = '';
  try {
    handle = decodeURIComponent(pathname.replace(/^\/u\//, '').replace(/\/$/, ''));
  } catch {
    /* malformed escape: no such member */
  }
  const p = previewOf(handle,viewer);
  if (!p) return { status: 404, html };
  const base = origin(req);
  const abs = (path) => (/^https:\/\//.test(path) ? path : base && path.startsWith('/') ? base + path : '');
  const image = abs(p.image || '') || abs('/assets/icon-512.png');
  const tags = [
    ['og:type', 'profile'],
    ['og:site_name', 'Rarityfolio'],
    ['og:title', p.title],
    ['og:description', p.description],
    ['og:url', abs(profilePath(handle))],
    ['og:image', image],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => `<meta property="${k}" content="${attr(v)}" />`);
  tags.push('<meta name="twitter:card" content="summary" />');
  if (abs(profilePath(handle))) tags.push(`<link rel="canonical" href="${attr(abs(profilePath(handle)))}" />`);
  html = html
    .replace(/<title>[^<]*<\/title>/, `<title>${attr(p.title)}</title>`)
    .replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/>/, `<meta name="description" content="${attr(p.description)}" />`)
    .replace('</head>', '  ' + tags.join('\n    ') + '\n  </head>');
  return { status: 200, html };
}

register({
  'GET collector': { auth: 'none', fn: ({ u, q }) => collectorProfile(u, q.handle || '') },
  'GET collector-settings': { auth: 'member', fn: ({ u }) => ownerSettings(u) },
  'POST collector-settings': { auth: 'member', fn: ({ u, b }) => saveSettings(u, b) },
  'GET collector-cards': { auth: 'member', fn: ({ u, q }) => ownCards(u, q.q) },
});
