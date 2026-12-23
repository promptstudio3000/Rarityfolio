// The visual layer of the scanner: the CardCorpus Scanner (ONNX) in a local Python service
// (deploy/scan-service). It finds the card in the photo, matches its picture against our catalogue
// and reads the number; this module maps its decision to the scanner's shape and adds what the
// live view shows on each card (owned copies, a reference price).
// Fast live paths:
//   - b.crops: array of small already-straightened card JPEGs -> POST /embed-crops (one batched ViT pass)
//   - b.numberOnly: one straightened card JPEG + candidates -> POST /read-number (CRNN only, no DINOv3 re-run)
//   - b.quads: legacy full-frame quads -> POST /identify
import { env } from './env.mjs';
import { all, fail, jpShown } from './db.mjs';
import { scanCards } from './scan.mjs';
import { photoOf } from './scan-ai.mjs';
import { mtgPrintsOf, mtgPrintsNamed, mtgCandidates } from './mtg-scan.mjs';

const service = () => (env('SCAN_SERVICE') || 'http://127.0.0.1:4389').replace(/\/+$/, '');
export const matchEnabled = () => env('SCAN_MODEL') !== 'off';
const MAX_QUADS = 12;
const MIN_PICTURE_PX = 420; // longer side of the card in the photo, px (about 300 px wide)

// Cached health probe (10 s) so GET /api/scan-match reports the true availability of scan-service.
// For Magic the service must also hold the Tithies picture layer ("mtg": prints in its index).
// Yu-Gi-Oh! and One Piece need their picture gallery ("galleries": pictures per game, gallery.py).
let healthCache = { at: 0, ok: false, mtg: false, galleries: {}, url: '' };
export async function matchHealthy(fetchImpl = fetch, game = 'pokemon') {
  if (!matchEnabled()) return false;
  const url = service();
  const now = Date.now();
  if (healthCache.url !== url || now - healthCache.at >= 10000) {
    let ok = false,
      mtg = false,
      galleries = {};
    try {
      const res = await fetchImpl(url + '/health', { signal: AbortSignal.timeout(1500) });
      ok = res.ok;
      if (ok) {
        const h = await res.json().catch(() => ({}));
        mtg = Number(h.mtg) > 0;
        galleries = h.galleries && typeof h.galleries === 'object' ? h.galleries : {};
      }
    } catch {
      ok = false;
    }
    healthCache = { at: now, ok, mtg, galleries, url };
  }
  if (game === 'mtg') return healthCache.ok && healthCache.mtg;
  if (game === 'pokemon') return healthCache.ok;
  return healthCache.ok && Number(healthCache.galleries[game]) > 0;
}

// Per actor (member user id, or IP for guests) and 10 minutes: 600 identifications and 1,500 live frames.
const recent = new Map();
function limit(actor, kind, max) {
  const key = kind + ':' + actor,
    now = Date.now(),
    list = (recent.get(key) || []).filter((t) => t > now - 600000);
  if (list.length >= max) fail('try_later', 429);
  list.push(now);
  recent.set(key, list);
  if (recent.size > 10000) for (const [k, v] of recent) if (!v.some((t) => t > now - 600000)) recent.delete(k);
}

// How long each kind of call may take. The service gets the same figure (X-Deadline-Ms) and drops
// a request that waited longer in its queue: nobody reads that answer any more.
const BUDGET = { '/match': 30000, '/mtg/match': 20000, '/gallery/match': 20000, '/identify': 30000, '/embed-crops': 12000, '/mtg/embed-crops': 25000, '/gallery/embed-crops': 25000, '/read-number': 15000, '/detect': 6000 };
async function call(path, body, headers, fetchImpl, label, contentType = 'application/octet-stream') {
  const budget = BUDGET[path] || 30000;
  let res;
  try {
    res = await fetchImpl(service() + path, {
      method: 'POST',
      // Japanese prints only for collectors who switched them on (server/jp-catalogue.mjs); the
      // service then lets its language model choose between a card's English and Japanese print.
      headers: { 'Content-Type': contentType, 'X-Deadline-Ms': String(budget), 'X-Langs': jpShown() ? 'en,ja' : 'en', ...headers },
      body,
      signal: AbortSignal.timeout(budget),
    });
  } catch (err) {
    console.error(label, err.message);
    fail('scan_model_unavailable', 503);
  }
  // A bad picture is the caller's fault, not an outage: clients must not switch the model off for it.
  if (res.status === 400 || res.status === 413) fail('invalid_image');
  // The service is alive but its queue is full or the request expired while waiting.
  if (res.status === 429) fail('scan_busy', 503);
  if (!res.ok) {
    console.error(label, 'scan service HTTP ' + res.status);
    fail('scan_model_unavailable', 503);
  }
  try {
    return await res.json();
  } catch (err) {
    console.error(label, err.message);
    fail('scan_model_unavailable', 503);
  }
}

/** Batch-enriches all candidate card ids across one or more scanner results in 3 SQL queries total. */
function enrichIds(user, allIds) {
  const uniqueIds = [...new Set(allIds.filter(Boolean))];
  if (!uniqueIds.length) return new Map();
  const cards = scanCards(uniqueIds);
  const ids = [...cards.keys()];
  if (!ids.length) return new Map();
  const idsJson = JSON.stringify(ids);
  const ownedMap = new Map(
    all(
      `SELECT p.card_id, coalesce(sum(h.qty),0) n FROM holdings h JOIN printings p ON p.id=h.printing_id
       WHERE h.user_id=? AND p.card_id IN (SELECT value FROM json_each(?)) GROUP BY p.card_id`,
      user,
      idsJson,
    ).map((r) => [r.card_id, r.n]),
  );
  const priceMap = new Map(
    all(
      `WITH ranked AS (
         SELECT p.card_id, pr.amount, pr.currency,
           row_number() OVER (PARTITION BY p.card_id ORDER BY pr.currency='USD' DESC, pr.observed DESC, pr.id DESC) r
         FROM prices pr JOIN printings p ON p.id=pr.printing_id
         WHERE p.card_id IN (SELECT value FROM json_each(?)) AND pr.currency IN ('USD','EUR')
       ) SELECT card_id, amount, currency FROM ranked WHERE r=1`,
      idsJson,
    ).map((r) => [r.card_id, { amount: r.amount, currency: r.currency }]),
  );
  for (const [id, c] of cards) {
    c.owned = ownedMap.get(id) || 0;
    c.price = priceMap.get(id) || null;
  }
  return cards;
}

function idsOf(r) {
  const raw = r.decision === 'auto' ? [r.card, ...(r.candidates || []).map(([id]) => id)] : r.decision === 'choose' ? r.choices || [] : [];
  return [...new Set(raw)].slice(0, 8);
}

function cardsOf(enriched, r) {
  return idsOf(r)
    .map((id) => enriched.get(id))
    .filter(Boolean);
}

export async function scanMatch(user, b, { fetchImpl = fetch, rateKey = user, game = 'pokemon', picture = null } = {}) {
  if (!matchEnabled()) fail('scan_model_unavailable', 503);
  if (game === 'mtg') return scanMtg(b, fetchImpl, rateKey);
  if (picture) return scanGallery(game, picture, b, fetchImpl, rateKey);
  if (b.crops !== undefined) return scanCrops(user, b, fetchImpl, rateKey);
  const photo = Buffer.from(photoOf(b.image), 'base64');
  if (b.numberOnly) return scanNumberOnly(user, b, photo, fetchImpl, rateKey);
  if (b.quads !== undefined) return scanQuads(user, b, photo, fetchImpl, rateKey);
  limit(rateKey, 'match', 600);
  const started = Date.now();
  const r = await call('/match', photo, { 'X-Crop': b.crop ? '1' : '0' }, fetchImpl, 'scan-match');
  const enriched = enrichIds(user, idsOf(r));
  const candidates = cardsOf(enriched, r);
  // The picture alone may decide only when the card is large enough in the photo: on small cards a
  // lone best match was wrong in measurements (design/SKENER-AUDIT.md, J5). The number always may.
  const pictureOnly = r.why === 'picture' && r.read_ok !== true;
  const card = r.decision === 'auto' && !(pictureOnly && r.px < MIN_PICTURE_PX) ? candidates.find((c) => c.id === r.card) || null : null;
  const out = {
    status: card ? 'certain' : candidates.length ? 'choose' : 'none',
    card: card?.id || null,
    candidates,
    via: 'model',
    why: r.why || null,
    read: r.read?.text || null,
    quad: r.quad || null,
    sim: r.candidates?.[0]?.[1] ?? null,
    ms: Date.now() - started,
  };
  console.log('scan-match ' + JSON.stringify({ status: out.status, card: out.card, why: out.why, read: out.read, sim: out.sim, ms: out.ms, crop: !!b.crop }));
  return out;
}

// Magic picture layer (deploy/scan-service/mtg_print.py). Measured on 833 synthetic phone shots
// (design/SKENER-OCR-MERENI.md): a best print at 0.80+ that leads the next print by 0.10 was never
// wrong; a best name leading the next name by 0.08 was never wrong either. The bars here are a
// little higher, because real photos score lower than shots made from the index's own pictures.
export const MTG_PRINT = { sim: 0.82, lead: 0.1 };
export const MTG_NAME = { sim: 0.72, lead: 0.08 };

/** One Magic card: certain print, or the prints of a certain name for the device's OCR number to pick from. */
export function decideMtg(found) {
  const [best] = found;
  if (!best) return { status: 'none', cards: [], pool: false };
  const nextPrint = found.find((x) => x.card.id !== best.card.id)?.sim ?? 0;
  const nextName = found.find((x) => x.card.name !== best.card.name)?.sim ?? 0;
  if (best.sim >= MTG_PRINT.sim && best.sim - nextPrint >= MTG_PRINT.lead) return { status: 'certain', cards: [best.card], pool: false };
  if (best.sim >= MTG_NAME.sim && best.sim - nextName >= MTG_NAME.lead) {
    const named = mtgPrintsNamed(best.card);
    const seen = new Set(found.map((x) => x.card.id));
    return { status: 'choose', cards: [...found.filter((x) => x.card.name === best.card.name).map((x) => x.card), ...named.filter((c) => !seen.has(c.id))], pool: true };
  }
  return { status: 'none', cards: [], pool: false };
}

/**
 * A binder page of a game with a picture layer: straightened crops → one answer per crop, in the
 * shape of scanCrops. There is no number reading for these games, so a print the picture cannot
 * settle stays "likely" with its prints as candidates, for the collector to pick from.
 */
async function pictureCrops(b, path, headers, resolve, fetchImpl, rateKey, label) {
  if (!Array.isArray(b.crops) || !b.crops.length || b.crops.length > MAX_QUADS) fail('invalid_image');
  const crops = b.crops.map((img) => photoOf(img));
  limit(rateKey, 'match', 600);
  const started = Date.now();
  const r = await call(path, JSON.stringify({ crops }), headers, fetchImpl, label, 'application/json');
  const results = (r.results || []).slice(0, crops.length).map((x) => {
    const { status, candidates, sim } = resolve(Array.isArray(x?.top) ? x.top.slice(0, 20) : []);
    return {
      status: status === 'certain' ? 'certain' : candidates.length ? 'likely' : 'none',
      card: candidates[0]?.id || null,
      candidates,
      sims: [],
      flipped: false,
      need_number: false,
      why: 'picture',
      read: null,
      sim,
      confirmed: false,
    };
  });
  const ms = Date.now() - started;
  console.log(label + ' ' + JSON.stringify({ n: crops.length, statuses: results.map((x) => x.status), ms }));
  return { results, via: 'model', number: false, ms };
}

async function scanMtg(b, fetchImpl, rateKey) {
  if (b.crops !== undefined)
    return pictureCrops(b, '/mtg/embed-crops', {}, (top) => {
      const found = mtgPrintsOf(top);
      const d = decideMtg(found);
      return { status: d.status, candidates: mtgCandidates(d.cards.slice(0, 40)), sim: found[0]?.sim ?? null };
    }, fetchImpl, rateKey, 'scan-match mtg crops');
  // The live view uses the Pokémon detector's paths; Magic has the single card and the binder page.
  if (b.quads !== undefined || b.numberOnly) fail('scan_model_unavailable', 503);
  const photo = Buffer.from(photoOf(b.image), 'base64');
  limit(rateKey, 'match', 600);
  const started = Date.now();
  const r = await call('/mtg/match', photo, { 'X-Crop': b.crop ? '1' : '0' }, fetchImpl, 'scan-match mtg');
  const found = mtgPrintsOf(Array.isArray(r.top) ? r.top.slice(0, 20) : []);
  const d = decideMtg(found);
  const candidates = mtgCandidates(d.cards.slice(0, 40));
  const out = {
    status: d.status,
    card: d.status === 'certain' ? candidates[0]?.id || null : null,
    candidates,
    pool: d.pool,
    via: 'model',
    why: 'picture',
    read: null,
    sim: found[0]?.sim ?? null,
    ms: Date.now() - started,
  };
  const lead = found.find((x) => x.card.id !== found[0]?.card.id)?.sim ?? null;
  console.log('scan-match mtg ' + JSON.stringify({ status: out.status, card: out.card || found[0]?.card.id || null, sim: out.sim, next: lead, n: candidates.length, ms: out.ms }));
  return out;
}

// Yu-Gi-Oh! and One Piece: the same recogniser against a gallery of our own catalogue pictures
// (deploy/scan-service/gallery.py). A gallery key is a picture: a One Piece code, a Yu-Gi-Oh!
// artwork (passcode) that every set print of it shares. Thresholds from design/SKENER-OCR-MERENI.md.
export const GALLERY = {
  ygo: { key: { sim: 0.8, lead: 0.1 }, name: { sim: 0.72, lead: 0.08 } },
  op: { key: { sim: 0.8, lead: 0.1 }, name: { sim: 0.72, lead: 0.08 } },
};

/**
 * found: [{ key, sim, name, cards }] best first (reader.picture.of). A sure picture with one card is
 * certain; a sure picture with several prints (Yu-Gi-Oh! sets) or a sure name hands its cards to
 * the device's OCR, whose printed code picks one (identify with pool).
 */
export function decideGallery(found, th, named) {
  const [best] = found;
  if (!best) return { status: 'none', cards: [], pool: false };
  const nextKey = found.find((x) => x.key !== best.key)?.sim ?? 0;
  const keySure = best.sim >= th.key.sim && best.sim - nextKey >= th.key.lead;
  if (keySure && best.cards.length === 1) return { status: 'certain', cards: best.cards, pool: false };
  if (keySure) return { status: 'choose', cards: best.cards, pool: true };
  if (best.sim < th.name.sim) return { status: 'none', cards: [], pool: false };
  // A sure name, or up to 3 names whose pictures look alike (cards sharing a placeholder picture):
  // all their cards, for the printed code (or the user) to pick from.
  const names = [...new Set(found.filter((x) => x.sim >= best.sim - th.name.lead).map((x) => x.name))];
  if (names.length > 3) return { status: 'none', cards: [], pool: false };
  const cards = new Map(best.cards.map((c) => [c.id, c]));
  for (const n of names) for (const c of named(n)) if (!cards.has(c.id)) cards.set(c.id, c);
  return { status: 'choose', cards: [...cards.values()], pool: true };
}

async function scanGallery(game, picture, b, fetchImpl, rateKey) {
  if (b.crops !== undefined)
    return pictureCrops(b, '/gallery/embed-crops', { 'X-Game': game }, (top) => {
      const found = picture.of(top);
      const d = decideGallery(found, GALLERY[game] || GALLERY.op, picture.named);
      return { status: d.status, candidates: picture.candidates(d.cards.slice(0, 40)), sim: found[0]?.sim ?? null };
    }, fetchImpl, rateKey, 'scan-match ' + game + ' crops');
  if (b.quads !== undefined || b.numberOnly) fail('scan_model_unavailable', 503);
  const photo = Buffer.from(photoOf(b.image), 'base64');
  limit(rateKey, 'match', 600);
  const started = Date.now();
  const r = await call('/gallery/match', photo, { 'X-Game': game, 'X-Crop': b.crop ? '1' : '0' }, fetchImpl, 'scan-match ' + game);
  const found = picture.of(Array.isArray(r.top) ? r.top.slice(0, 20) : []);
  const d = decideGallery(found, GALLERY[game] || GALLERY.op, picture.named);
  const candidates = picture.candidates(d.cards.slice(0, 40));
  const out = {
    status: d.status,
    card: d.status === 'certain' ? candidates[0]?.id || null : null,
    candidates,
    pool: d.pool,
    via: 'model',
    why: 'picture',
    read: null,
    sim: found[0]?.sim ?? null,
    ms: Date.now() - started,
  };
  const next = found.find((x) => x.key !== found[0]?.key)?.sim ?? null;
  console.log('scan-match ' + game + ' ' + JSON.stringify({ status: out.status, key: found[0]?.key || null, sim: out.sim, next, n: candidates.length, ms: out.ms }));
  return out;
}

/** Fast live batch of small already-straightened card crops (15–30 KB each) -> single batched ViT pass. */
async function scanCrops(user, b, fetchImpl, rateKey) {
  if (!Array.isArray(b.crops) || !b.crops.length || b.crops.length > MAX_QUADS) fail('invalid_image');
  const crops = b.crops.map((img) => photoOf(img));
  limit(rateKey, 'match', 600);
  const started = Date.now();
  const r = await call('/embed-crops', JSON.stringify({ crops }), {}, fetchImpl, 'scan-match crops', 'application/json');
  const list = (r.results || []).slice(0, crops.length);
  const enriched = enrichIds(user, list.flatMap(idsOf));
  const results = list.map((x) => {
    const candidates = cardsOf(enriched, x);
    const best = x.decision === 'auto' ? candidates.find((c) => c.id === x.card) || null : null;
    // Strong non-twin picture match (need_number === false) can be shown immediately without waiting for CRNN.
    const sure = !!best && x.need_number === false;
    const status = !candidates.length ? 'none' : sure ? 'certain' : 'likely';
    return {
      status,
      card: (best || candidates[0])?.id || null,
      candidates,
      sims: (x.candidates || []).slice(0, 10),
      flipped: !!x.flipped,
      need_number: x.need_number !== false && !!candidates.length,
      why: x.why || null,
      read: null,
      px: x.px ?? null,
      confirmed: false, // the printed number has not been read: never bulk-add on this alone
    };
  });
  const ms = Date.now() - started;
  console.log('scan-match crops ' + JSON.stringify({ n: crops.length, statuses: results.map((x) => x.status), ms }));
  return { results, via: 'model', number: false, ms };
}

/** Second-stage CRNN number confirmation on a crisp straightened crop without re-running DINOv3. */
async function scanNumberOnly(user, b, photo, fetchImpl, rateKey) {
  if (!Array.isArray(b.candidates) || !b.candidates.length || b.candidates.length > 12) fail('invalid_candidates');
  const sims = b.candidates.map((c) => {
    if (!Array.isArray(c) || c.length !== 2 || typeof c[0] !== 'string' || !Number.isFinite(Number(c[1]))) fail('invalid_candidates');
    return [c[0].slice(0, 120), Math.round(Number(c[1]) * 10000) / 10000];
  });
  limit(rateKey, 'match', 600);
  const started = Date.now();
  const r = await call(
    '/read-number',
    photo,
    { 'X-Candidates': JSON.stringify(sims), 'X-Flipped': b.flipped ? '1' : '0' },
    fetchImpl,
    'scan-match number',
  );
  const enriched = enrichIds(user, idsOf(r));
  const candidates = cardsOf(enriched, r);
  const best = r.decision === 'auto' ? candidates.find((c) => c.id === r.card) || null : null;
  const sure = !!best && (r.why !== 'picture' || r.read_ok === true);
  const status = !candidates.length ? 'none' : sure ? 'certain' : r.decision === 'choose' ? 'choose' : 'likely';
  const ms = Date.now() - started;
  console.log('scan-match number ' + JSON.stringify({ status, card: (best || candidates[0])?.id || null, read: r.read?.text || null, ms }));
  return {
    status,
    card: (best || candidates[0])?.id || null,
    candidates,
    why: r.why || null,
    read: r.read?.text || null,
    px: r.px ?? null,
    confirmed: sure && r.read_ok === true,
    via: 'model',
    ms,
  };
}

/** Corners as the live view sends them: 1–12 quads of 4 [x, y] pairs, 0–1 of the frame. */
function quadsOf(v) {
  if (!Array.isArray(v) || !v.length || v.length > MAX_QUADS) fail('invalid_quads');
  return v.map((q) => {
    if (!Array.isArray(q) || q.length !== 4) fail('invalid_quads');
    return q.map((p) => {
      if (!Array.isArray(p) || p.length !== 2 || !p.every((n) => Number.isFinite(n) && n >= -0.2 && n <= 1.2)) fail('invalid_quads');
      return p.map((n) => Math.round(n * 10000) / 10000);
    });
  });
}

/**
 * Several cards of one live frame. Status per card:
 *   certain  the full pass agrees: the printed number confirmed the picture (or settled twins)
 *   likely   a best guess: the quick pass, or the picture alone without a readable number
 *   choose   twins or a close call the number could not settle: the user picks later
 *   none     not a card we know
 */
async function scanQuads(user, b, photo, fetchImpl, rateKey) {
  const quads = quadsOf(b.quads);
  const number = b.number !== false;
  limit(rateKey, 'match', 600);
  const started = Date.now();
  const r = await call('/identify', photo, { 'X-Quads': JSON.stringify(quads), 'X-Number': number ? '1' : '0' }, fetchImpl, 'scan-match live');
  const list = (r.results || []).slice(0, quads.length);
  const enriched = enrichIds(user, list.flatMap(idsOf));
  const results = list.map((x) => {
    const candidates = cardsOf(enriched, x);
    const best = x.decision === 'auto' ? candidates.find((c) => c.id === x.card) || null : null;
    const sure = !!best && number && (x.why !== 'picture' || x.read_ok === true);
    const status = !candidates.length ? 'none' : sure ? 'certain' : x.decision === 'choose' && number ? 'choose' : 'likely';
    return { status, card: (best || candidates[0])?.id || null, candidates, why: x.why || null, read: x.read?.text || null, px: x.px ?? null };
  });
  const ms = Date.now() - started;
  console.log('scan-match live ' + JSON.stringify({ n: quads.length, number, statuses: results.map((x) => x.status), ms }));
  return { results, via: 'model', number, ms };
}

/** Every card in a live camera frame: corners 0–1 of the frame, best first. */
export async function scanFrame(user, b, { fetchImpl = fetch, rateKey = user } = {}) {
  if (!matchEnabled()) fail('scan_model_unavailable', 503);
  const photo = Buffer.from(photoOf(b.image), 'base64');
  limit(rateKey, 'frame', 1500);
  const r = await call('/detect', photo, {}, fetchImpl, 'scan-frame');
  const w = r.w || 1,
    h = r.h || 1;
  return {
    cards: (r.cards || []).slice(0, 60).map((c) => ({ corners: c.quad.map(([x, y]) => [x / w, y / h]), score: c.score })),
    ms: r.ms ?? null,
  };
}
