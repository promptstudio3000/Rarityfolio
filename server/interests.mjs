// "Co sbíráš?" (expansion plan, phase 1): the collector's interests, picked after the first sign-in
// and changed later under "Spravovat zájmy".
//
// An interest is a built-in card game ('pokemon', 'mtg', 'ygo', 'op') or a collection preset
// ('coins', 'lego', 'books'…, server/collection-presets.mjs). Picking one shows it: a game leaves
// users.space_order.hidden, a preset gets its collection (a hidden one comes back, else a new one
// is made from the preset). Unpicking only hides: the game goes to `hidden`, the preset's
// collections are archived, and every item, card and photo stays. users.interests keeps the
// picked keys in their order and the time of the choice; without it the account has not chosen yet.
import { one, all, run, str, fail, transaction, GAMES } from './db.mjs';
import { register } from './v2/routes.mjs';
import { saveSpace } from './collections.mjs';
import { PRESETS } from './collection-presets.mjs';

const isPreset = (k) => k !== 'blank' && Object.hasOwn(PRESETS, k);
const parse = (s, fallback) => {
  try {
    return s ? JSON.parse(s) : fallback;
  } catch {
    return fallback;
  }
};
const inLang = (v, lang) => (Array.isArray(v) ? (lang === 'cs' ? v[0] : v[1]) : v);

/** Interests shown today: visible games and the presets of collections that are not hidden. */
function shown(u) {
  const hidden = new Set(parse(one('SELECT space_order FROM users WHERE id=?', u)?.space_order, {}).hidden || []);
  const presets = all("SELECT DISTINCT preset FROM spaces WHERE user_id=? AND archived IS NULL AND preset IS NOT NULL AND preset<>'blank'", u).map((r) => r.preset);
  return [...GAMES.filter((g) => !hidden.has(g)), ...presets.filter(isPreset)];
}

/** Games the account already has cards in (holdings by id prefix; Japanese cards are Pokémon). */
function gamesOwned(u) {
  const out = new Set(all('SELECT DISTINCT game_of(printing_id) g FROM holdings WHERE user_id=?', u).map((r) => r.g));
  try {
    if (one('SELECT 1 FROM jp_holdings WHERE user_id=? LIMIT 1', u)) out.add('pokemon');
  } catch {
    /* no Japanese table in a minimal database */
  }
  return out;
}

/**
 * GET collections/interests → { done, picked, at }. Before the first choice `picked` is a
 * suggestion: games with cards and the presets of the account's collections (empty for a new account).
 */
export function interestsOf(u) {
  const saved = parse(one('SELECT interests FROM users WHERE id=?', u)?.interests, null);
  if (saved) {
    const now = new Set(shown(u));
    // Keep the collector's order; add what appeared since (a collection made from "+ Nová sbírka").
    const picked = [...saved.picked.filter((k) => now.has(k)), ...[...now].filter((k) => !saved.picked.includes(k))];
    return { done: true, picked, at: saved.at };
  }
  const owned = gamesOwned(u);
  const presets = shown(u).filter(isPreset);
  return { done: false, picked: [...GAMES.filter((g) => owned.has(g)), ...presets], at: null };
}

/**
 * POST collections/interests { picked: [keys], custom?: name, lang? } applies the choice and
 * returns { done, picked, created: [collection ids made now], first: the key to open }.
 * Sending the same choice twice changes nothing (no second collection).
 */
export function saveInterests(u, b) {
  const lang = b.lang === 'cs' ? 'cs' : 'en';
  const raw = (Array.isArray(b.picked) ? b.picked : []).slice(0, 60).map((k) => String(k));
  for (const k of raw) if (!GAMES.includes(k) && !isPreset(k)) fail('invalid_choice');
  const picked = [...new Set(raw)];
  const custom = b.custom ? str(String(b.custom), 40) : '';
  if (!picked.length && !custom) fail('pick_one');
  return transaction(() => {
    const created = [];
    const previous = parse(one('SELECT interests FROM users WHERE id=?',u)?.interests, {});
    const hiddenByChoice = new Set(previous.archivedSpaces || []);

    // Games: picked ones leave `hidden`, the others join it; the switcher order stays.
    const order = parse(one('SELECT space_order FROM users WHERE id=?', u)?.space_order, {});
    const hidden = new Set(order.hidden || []);
    for (const g of GAMES) picked.includes(g) ? hidden.delete(g) : hidden.add(g);
    run('UPDATE users SET space_order=? WHERE id=?', JSON.stringify({ order: order.order || [], hidden: [...hidden] }), u);
    // Presets: bring back or make the picked ones, hide the collections of the others.
    const spaces = all('SELECT id,preset,archived FROM spaces WHERE user_id=?', u);
    let firstSpace = null;
    for (const k of picked.filter(isPreset)) {
      const mine = spaces.filter((s) => s.preset === k);
      if (mine.length) {
        for (const s of mine) {
          if (s.archived && hiddenByChoice.delete(s.id)) {
            run('UPDATE spaces SET archived=NULL WHERE id=?',s.id);
            s.archived = null;
          }
        }
        const visible = mine.find(s => !s.archived);
        if (visible) firstSpace ??= String(visible.id);
      } else {
        const p = PRESETS[k];
        const s = saveSpace(u, { preset: k, name: inLang(p.name, lang), palette: p.palette, mark: p.mark, lang });
        created.push(s.id);
        firstSpace ??= String(s.id);
      }
    }
    for (const s of spaces) if (s.preset && isPreset(s.preset) && !picked.includes(s.preset) && !s.archived) {
      run('UPDATE spaces SET archived=CURRENT_TIMESTAMP WHERE id=?',s.id);
      hiddenByChoice.add(s.id);
    }
    let lastCustom = previous.lastCustom;
    if (custom && lastCustom?.name === custom && one('SELECT 1 FROM spaces WHERE id=? AND user_id=?',lastCustom.id,u)) {
      firstSpace ??= String(lastCustom.id);
    } else if (custom) {
      const s = saveSpace(u, { preset: 'blank', name: custom, lang });
      created.push(s.id);
      lastCustom = {name:custom,id:s.id};
      firstSpace ??= String(s.id);
    }
    run('UPDATE users SET interests=? WHERE id=?', JSON.stringify({ picked, archivedSpaces:[...hiddenByChoice], lastCustom, at:new Date().toISOString() }), u);
    const first = picked[0] ? (GAMES.includes(picked[0]) ? picked[0] : firstSpace) : firstSpace;
    return { ...interestsOf(u), created, first };
  });
}

register({
  'GET collections/interests': { auth: 'user', fn: ({ u }) => interestsOf(u) },
  'POST collections/interests': { auth: 'user', fn: ({ u, b }) => saveInterests(u, b) },
});
