// One scanner reader per game (design/SBIRKY-VRSTVY.md kap. 12). The request's game (header
// X-Collector-Game, Pokémon without it) picks the reader, and a game without one gets no result,
// never another game's reader. keepGame() is the last guard on every scan answer: a card of
// another game never leaves the server, so a Pokémon scan can never open a Magic card and back.
//
// A new game registers its reader in its own module:
//   registerScanReader('ygo', { identify, candidates, image: false, ai: false })
//   identify(text, hints, filter) → { certain, twins, candidates, read }   (shape of scan.mjs identify)
//   candidates(text, filter)      → [candidate]                            (the manual search box)
//   image / ai: whether the image model (scan-match) and the AI reading (scan-ai) know this game.
//   live: whether the live view's frame detection (scan-frame, scan-match crops/quads) does.
import { activeGame, gameOf } from './db.mjs';

const readers = new Map();
export function registerScanReader(game, reader) {
  readers.set(game, { image: false, ai: false, live: false, ...reader });
}
/** The reader of a game; null when the game has none or the request asked for another game. */
export function scanReader(game = activeGame(), asked = game) {
  return asked === game ? readers.get(game) || null : null;
}
export const emptyIdentify = () => ({ certain: null, twins: 0, candidates: [], read: { numbers: [], codes: [] } });

const mine = (id, game) => typeof id === 'string' && gameOf(id) === game;
/** Drops every card of another game from a scan answer (identify, candidates, scan-match, scan-ai). */
export function keepGame(r, game = activeGame()) {
  if (Array.isArray(r)) return r.filter((c) => c && mine(c.id, game)).map((c) => keepGame(c, game));
  if (!r || typeof r !== 'object') return r;
  const out = { ...r };
  if (Array.isArray(out.candidates)) out.candidates = out.candidates.filter((c) => c && mine(c.id, game));
  if (Array.isArray(out.results)) out.results = out.results.map((x) => keepGame(x, game));
  if (out.certain && !mine(out.certain.id, game)) out.certain = null;
  if (typeof out.card === 'string' && !mine(out.card, game)) {
    out.card = null;
    out.printing = null;
    if (out.status === 'certain') out.status = out.candidates?.length ? 'choose' : 'none';
  }
  if (typeof out.hint === 'string' && !mine(out.hint, game)) out.hint = null;
  if (typeof out.printing === 'string' && !mine(out.printing, game)) out.printing = null;
  if (Array.isArray(out.printings)) out.printings = out.printings.filter((p) => !p?.id || mine(p.id, game));
  return out;
}
