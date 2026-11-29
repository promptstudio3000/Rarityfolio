// Builds data/cardmarket-ids.json.gz: which Cardmarket product each catalogue card is.
//   node scripts/match-cardmarket.mjs --db SEEDED.sqlite [--cache DIR] [--ai] [--ai-limit N] [--report FILE] [--holdout N]
// 1. TCGdex Cardmarket IDs (data/card-traits.json.gz). With several IDs, the one in the set's main
//    expansion (Cardmarket keeps Poké Ball patterns, stamps and similar in separate expansions).
//    An ID that TCGdex gives to two cards, or whose product is another kind of card ("Snorlax" →
//    "Snorlax VMAX"), is not trusted: the card goes through step 2 again.
// 2. Cards without an ID: the Cardmarket expansion of the set (from step 1, or the expansion whose
//    unclaimed product names clearly cover the set best), then the only unclaimed product there
//    with the same name (Cardmarket spellings such as "MCharizard EX", "Gold Star", "Lv.10").
// 3. --ai: the rest with candidates in that expansion go to a vision model (Ollama Cloud, the
//    scanner's OLLAMA_API_KEY) with the card's own official image. Where every candidate names its
//    attacks ("Eelektrik [Dynamotor | Electric Ball]"), a blind reading of the card's ability and
//    attack names (no candidates in the prompt) must equal exactly one of them. Otherwise the model
//    chooses among the candidates; the choice counts only for a listed candidate without an
//    identically named twin, with confidence ≥ 0.8 and attack names agreeing with the blind reading.
//    TCGdex IDs of cards that only Cardmarket would price are checked the same way against
//    same-name products with other attacks. The model never sees or gives a price.
// 4. A card whose printing costs over four times more or less at TCGplayer (from $5) keeps no
//    Cardmarket product: such a gap points to a wrong product more often than to the market.
// --holdout N hides N % of the TCGdex IDs and reports how many steps 2–3 recover; nothing is written.
// Answers are cached in --cache, so a rerun only asks about new cards. Image conversion uses macOS sips.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { PRODUCTS_URL, GUIDE_URL } from '../server/cardmarket-guide.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const root = fileURLToPath(new URL('../', import.meta.url));
const dbPath = opt('--db', join(root, 'runtime/rarityfolio.sqlite'));
const cache = opt('--cache', join(tmpdir(), 'rarityfolio-cardmarket'));
const useAi = args.includes('--ai');
const aiLimit = Number(opt('--ai-limit', Infinity));
mkdirSync(cache, { recursive: true });
const gz = (p) => JSON.parse(gunzipSync(readFileSync(p)));

async function download(url) {
  const file = join(cache, new Date().toISOString().slice(0, 10) + '-' + url.split('/').pop());
  if (!existsSync(file)) {
    const res = await fetch(url, { headers: { 'User-Agent': 'Rarityfolio/1.0' }, signal: AbortSignal.timeout(120000) });
    if (!res.ok) throw Error(url + ' HTTP ' + res.status);
    writeFileSync(file + '.partial', Buffer.from(await res.arrayBuffer()));
    renameSync(file + '.partial', file);
  }
  return JSON.parse(readFileSync(file));
}

// Comparable name: bracket qualifiers and DP-era "Lv.10" dropped, symbols spelled out, words sorted.
const words = (s) =>
  String(s || '')
    .replace(/&female;|♀/g, ' female ')
    .replace(/&male;|♂/g, ' male ')
    .replace(/☆/g, ' gold star ')
    .replace(/δ/g, ' delta ')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const nameKey = (raw, product = false) => {
  let s = String(raw || '');
  if (product) s = s.replace(/\s*\[[^\]]*\]/g, '').replace(/\s+Lv\.\s*\d+\b/gi, '').replace(/\s*\(V\d+\)\s*$/i, '');
  // "M Charizard EX" (catalogue) and "MCharizard EX" (Cardmarket) are the same Mega card.
  s = s.replace(/^M\s+(?=[A-Z])/, 'M');
  return words(s)
    .split(' ')
    .filter((w) => w && w !== 'species')
    .sort()
    .join(' ');
};
const firstWord = (raw) => words(String(raw).replace(/^M\s+(?=[A-Z])/, 'M')).split(' ')[0];
/** Attack names in the last bracket, e.g. ["dynamotor", "electric ball"]; [] for letters and type codes. */
const attacksOf = (name) => {
  const m = /\[([^\]]*)\]\s*$/.exec(name);
  if (!m || /^[A-Z]{1,3}$/.test(m[1].trim())) return [];
  return m[1].split('|').map(words).filter(Boolean).sort();
};
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

const db = new DatabaseSync(dbPath, { readOnly: true });
const cards = db
  .prepare('SELECT c.id,c.name,c.number,c.set_id,s.name set_name FROM cards c JOIN sets s ON s.id=c.set_id ORDER BY c.id')
  .all();
if (cards.length < 1000) throw Error('Use a seeded database with the full catalogue (--db)');
const byId = new Map(cards.map((c) => [c.id, c]));
const traits = gz(join(root, 'data/card-traits.json.gz'));
// --holdout N: hide the TCGdex IDs of about N % of the single-ID cards, match them like the rest
// and report how many came back right. Nothing is written in this mode.
const holdout = Number(opt('--holdout', 0));
const truth = new Map();
if (holdout)
  for (const [id, t] of Object.entries(traits.cards))
    if (t.cm?.length === 1 && createHash('sha1').update(id).digest()[0] % 100 < holdout) {
      truth.set(id, t.cm[0]);
      traits.cards[id] = { ...t, cm: [] };
    }
const images = new Map(gz(join(root, 'data/card-images.json.gz')).cards.map((c) => [c.id, c.asset]));
const list = await download(PRODUCTS_URL);
const guide = new Map((await download(GUIDE_URL)).priceGuides.map((g) => [g.idProduct, g]));
const products = new Map(list.products.map((p) => [p.idProduct, p]));

const mapping = {},
  stats = { tcgdex: 0, name: 0, ai: 0 },
  unmatched = {},
  report = [];
const miss = (reason, card, info = '') => {
  unmatched[reason] = (unmatched[reason] || 0) + 1;
  if (card) report.push([card.id, card.set_id, card.name, reason, info]);
};
// Candidates for a card left without a product, shown in its detail with the likeliest one first
// so that a member can confirm the right product: { card_id: { c: [idProduct…], best, why } }.
const candidates = {};
const numberKey = (n) => [String(n).replace(/\d.*$/, ''), parseInt(String(n).match(/\d+/)?.[0] || '0', 10)];
const byNumber = (a, b) => {
  const [x, y] = [numberKey(a.number), numberKey(b.number)];
  return x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] - y[1];
};
// Likeliest: for same-named products, the one whose rank by Cardmarket ID equals the card's rank by
// number among the set's cards of that name (true for 98.8 % of the known pairs); else the first.
function likeliest(card, ids) {
  const key = nameKey(card.name);
  const same = ids.map((id) => products.get(id)).filter((p) => nameKey(p.name, true) === key).sort((a, b) => a.idProduct - b.idProduct);
  if (same.length > 1) {
    const sibs = cards.filter((x) => x.set_id === card.set_id && nameKey(x.name) === key).sort(byNumber);
    if (sibs.length === same.length) return same[sibs.findIndex((x) => x.id === card.id)].idProduct;
  }
  return (same[0] || products.get(ids[0])).idProduct;
}
function offer(card, list, why, best = null) {
  const ids = [...new Set(list.map((p) => (typeof p === 'number' ? p : p?.idProduct)))].filter((id) => products.has(id)).slice(0, 8);
  if (!card || !ids.length) return;
  candidates[card.id] = { c: ids, best: ids.includes(best) ? best : likeliest(card, ids), why };
}
// Events that are not a final outcome (the card may still be matched later).
const notes = {};
const note = (reason, card, info = '') => {
  notes[reason] = (notes[reason] || 0) + 1;
  if (card) report.push([card.id, card.set_id, card.name, reason, info]);
};

// 1. TCGdex IDs. Every listed ID counts as claimed, also those of cards with several.
const claimed = new Set();
const setExpansions = new Map(),
  mainCounts = new Map();
const count = (map, set, e) => {
  const m = map.get(set) || new Map();
  m.set(e, (m.get(e) || 0) + 1);
  map.set(set, m);
};
const proposed = new Map();
for (const c of cards) {
  const ids = traits.cards[c.id]?.cm || [];
  for (const id of ids) {
    claimed.add(id);
    if (products.has(id)) count(setExpansions, c.set_id, products.get(id).idExpansion);
  }
  if (ids.length === 1) {
    proposed.set(c.id, ids[0]);
    if (products.has(ids[0])) count(mainCounts, c.set_id, products.get(ids[0]).idExpansion);
  }
}
const mainExpansion = new Map([...mainCounts].map(([set, m]) => [set, [...m].sort((a, b) => b[1] - a[1])[0][0]]));
for (const c of cards) {
  const ids = traits.cards[c.id]?.cm || [];
  if (ids.length < 2) continue;
  const main = ids.filter((id) => products.get(id)?.idExpansion === mainExpansion.get(c.set_id));
  if (main.length === 1) proposed.set(c.id, main[0]);
  else {
    miss('several_tcgdex_ids', c, ids.join(' '));
    offer(c, [...main, ...ids], 'several_ids', main.length ? Math.min(...main) : null);
  }
}
// A TCGdex ID whose product is another kind of card ("Snorlax" → "Snorlax VMAX", "Mewtwo" →
// "Mewtwo EX") is wrong; the card is matched again below.
const KINDS = new Set(['v', 'vmax', 'vstar', 'gx', 'ex', 'break', 'legend', 'prime', 'star', 'radiant', 'mega']);
const kinds = (raw) =>
  words(
    String(raw || '')
      .replace(/\s*\[[^\]]*\]/g, '')
      .replace(/\s+Lv\.\s*\d+\b/gi, '')
      .replace(/\s+LV\.?\s*X\b/gi, '')
      .replace(/^M\s*(?=[A-Z])/, 'Mega ')
      .replace(/Gold Star/gi, ' star '),
  )
    .split(' ')
    .filter((w) => KINDS.has(w))
    .sort()
    .join(' ');
const nameOf = new Map(cards.map((c) => [c.id, c.name]));
const recheck = new Set();
for (const [card, id] of proposed)
  if (products.has(id) && kinds(nameOf.get(card)) !== kinds(products.get(id).name)) {
    proposed.delete(card);
    recheck.add(card);
    note('tcgdex_other_card', byId.get(card), products.get(id).name);
  }
// An ID TCGdex gives to two cards is wrong for at least one of them: those cards are matched
// again below, with the shared product open to them.
const uses = new Map();
for (const id of proposed.values()) uses.set(id, (uses.get(id) || 0) + 1);
for (const [card, id] of proposed)
  if (uses.get(id) === 1) {
    mapping[card] = [id, 'tcgdex'];
    stats.tcgdex++;
  } else {
    recheck.add(card);
    claimed.delete(id);
  }

// 2. Expansions of the remaining sets.
const byExpansion = new Map();
for (const p of list.products) byExpansion.set(p.idExpansion, [...(byExpansion.get(p.idExpansion) || []), p]);
const pending = cards.filter((c) => !traits.cards[c.id]?.cm?.length || recheck.has(c.id));
const bySet = new Map();
for (const c of pending) bySet.set(c.set_id, [...(bySet.get(c.set_id) || []), c]);
// Unclaimed products per expansion: name → count.
const open = new Map();
for (const [e, ps] of byExpansion) {
  const m = new Map();
  for (const p of ps) if (!claimed.has(p.idProduct)) m.set(nameKey(p.name, true), (m.get(nameKey(p.name, true)) || 0) + 1);
  if (m.size) open.set(e, { names: m, size: [...m.values()].reduce((a, b) => a + b, 0) });
}
const expansionsOf = new Map(),
  guessed = new Map(),
  unclear = new Map();
for (const [set, rows] of bySet) {
  const known = setExpansions.get(set);
  if (known) {
    // Expansions that hold at least a fifth of the set's mapped cards.
    const total = [...known.values()].reduce((a, b) => a + b, 0);
    expansionsOf.set(set, [...known].filter(([, n]) => n >= total / 5).map(([e]) => e));
    continue;
  }
  // A set without any TCGdex ID: the expansion whose unclaimed products cover its names best. A
  // tie goes to an expansion of about the set's size only when the other is three times larger.
  const all = cards.filter((c) => c.set_id === set);
  const ranked = [...open]
    .map(([e, o]) => [e, all.filter((c) => o.names.has(nameKey(c.name))).length / all.length, o.size])
    .filter(([, cover, size]) => cover > 0 && size >= 0.6 * all.length)
    .sort((a, b) => b[1] - a[1] || a[2] - b[2]);
  const [best, second] = ranked;
  const clear = best && best[1] >= 0.75 && (!second || best[1] - second[1] >= 0.15 || second[2] >= 3 * best[2]);
  if (clear) guessed.set(set, best[0]);
  else unclear.set(set, ranked.filter((r, i) => r[1] >= 0.75 || i < 3));
}
const sameName = (c, e) =>
  (byExpansion.get(e) || []).filter((p) => !claimed.has(p.idProduct) && nameKey(p.name, true) === nameKey(c.name));
// Still unclear: a candidate that a set released on the same day already uses (Hidden Fates and
// its Shiny Vault, the World Championships decks of one year) wins when it is the only such one.
const released = new Map(db.prepare('SELECT id,released FROM sets').all().map((s) => [s.id, s.released]));
const usedOn = (day) =>
  new Set(
    [...mainExpansion, ...guessed].filter(([s]) => released.get(s) && released.get(s) === day).map(([, e]) => e),
  );
for (const [set, ranked] of unclear) {
  const near = usedOn(released.get(set));
  const hits = ranked.filter(([e, cover]) => cover >= 0.75 && near.has(e));
  if (hits.length === 1) guessed.set(set, hits[0][0]);
  else
    for (const c of bySet.get(set)) {
      miss('expansion_unclear', c, JSON.stringify(ranked.slice(0, 2)));
      const list = ranked.slice(0, 3).flatMap(([e]) => sameName(c, e));
      offer(c, list, 'expansion', list[0]?.idProduct); // best-covering expansion first
    }
}
// Sets may share an expansion (Trainer Deck A and B) only when their cards fit into it together.
const shared = new Map();
for (const [set, e] of guessed) shared.set(e, [...(shared.get(e) || []), set]);
for (const [e, sets] of shared) {
  const need = sets.reduce((n, s) => n + cards.filter((c) => c.set_id === s).length, 0);
  if (sets.length === 1 || need <= open.get(e).size) for (const s of sets) expansionsOf.set(s, [e]);
  else
    for (const s of sets)
      for (const c of bySet.get(s)) {
        miss('expansion_unclear', c, 'shared ' + e);
        offer(c, sameName(c, e), 'expansion');
      }
}
// Exact candidates: unclaimed products there with the same name; wider ones (same first word) for the AI.
const exact = new Map(),
  wide = new Map();
for (const c of pending) {
  const exps = expansionsOf.get(c.set_id);
  if (!exps) continue;
  const pool = exps.flatMap((e) => byExpansion.get(e) || []).filter((p) => !claimed.has(p.idProduct));
  const key = nameKey(c.name);
  exact.set(c.id, pool.filter((p) => nameKey(p.name, true) === key));
  wide.set(c.id, pool.filter((p) => firstWord(p.name) === firstWord(c.name)));
}
const demand = new Map();
for (const ps of exact.values()) for (const p of ps) demand.set(p.idProduct, (demand.get(p.idProduct) || 0) + 1);
const twins = (p, pool) => pool.some((q) => q !== p && q.name === p.name);
const needAi = [];
for (const c of pending) {
  const ps = exact.get(c.id);
  if (!ps) continue;
  if (ps.length === 1 && demand.get(ps[0].idProduct) === 1 && !twins(ps[0], wide.get(c.id))) {
    mapping[c.id] = [ps[0].idProduct, 'name'];
    stats.name++;
    continue;
  }
  const options = (ps.length ? ps : wide.get(c.id)).filter((p, _, all) => !twins(p, all));
  if (!options.length) {
    miss(ps.length ? 'identical_products' : 'no_product_with_name', c);
    offer(c, ps.length ? ps : wide.get(c.id), ps.length ? 'identical' : 'name');
  } else if (options.length > 30) {
    miss('too_many_candidates', c);
    offer(c, ps, 'name');
  } else if (!images.get(c.id)) {
    miss('no_image', c);
    offer(c, options, 'name');
  } else needAi.push([c, options]);
}

// 3. AI. The reading of ability and attack names is blind (no candidates in the prompt), so the
// attack check below does not depend on the model's choice.
const base = (process.env.OLLAMA_BASE_URL || 'https://ollama.com').replace(/\/+$/, '');
const model = process.env.OLLAMA_VISION_MODEL || 'gemma4:31b';
const answersPath = join(cache, 'answers.json');
const answers = existsSync(answersPath) ? JSON.parse(readFileSync(answersPath)) : {};
const READ = `This is an official scan of one Pokémon TCG card. Copy the names of its Abilities (also Poké-Powers, Poké-Bodies, Ancient Traits) and of its attacks exactly as printed, in printed order. Reply with exactly one JSON object: {"abilities": [string], "attacks": [string], "legible": true | false}. Use [] when there are none. Do not add anything that is not printed.`;
const choosePrompt = (c, options) => `The image is the official scan of one Pokémon TCG card from our catalogue: "${c.name}", number ${c.number}, set "${c.set_name}".
Which of these Cardmarket products is exactly this card? Cardmarket writes attack names in brackets, single letters or type codes for variants (e.g. [F] = Fighting, [GRW] = Grass/Fire/Water), "MCharizard EX" for M Charizard EX, "Gold Star" for ☆ and "Lv.10" for the level.
${options.map((p) => `${p.idProduct}: ${p.name}`).join('\n')}
Reply with exactly one JSON object: {"match": <product id number or null>, "confidence": 0..1}. Use null when no product is clearly this card or when two products could both be it.`;
async function chat(c, content, key) {
  if (answers[key]) return answers[key];
  const src = join(root, 'public', images.get(c.id));
  const jpg = join(cache, 'img-' + createHash('sha1').update(src).digest('hex').slice(0, 12) + '.jpg');
  if (!existsSync(jpg)) execFileSync('sips', ['-s', 'format', 'jpeg', src, '--out', jpg], { stdio: 'ignore' });
  const res = await fetch(base + '/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.OLLAMA_API_KEY },
    body: JSON.stringify({
      model,
      stream: false,
      think: false,
      format: 'json',
      options: { temperature: 0 },
      messages: [{ role: 'user', content, images: [readFileSync(jpg).toString('base64')] }],
    }),
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) throw Error('Ollama HTTP ' + res.status);
  const text = (await res.json()).message?.content || '';
  return (answers[key] = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)));
}
const reading = (c) => chat(c, READ, 'read|' + c.id + '|' + model);
const choice = (c, options) =>
  chat(c, choosePrompt(c, options), 'choose|' + c.id + '|' + model + '|' + options.map((p) => p.idProduct).join(','));
/** True when the product's bracketed names equal what was read off the card. */
const attacksAgree = (p, r) => {
  const printed = attacksOf(p.name);
  const attacks = (r.attacks || []).map(words).filter(Boolean).sort();
  const both = [...(r.abilities || []), ...(r.attacks || [])].map(words).filter(Boolean).sort();
  return r.legible !== false && attacks.length > 0 && (same(printed, attacks) || same(printed, both));
};
/** The accepted product, or the reason none was accepted. */
async function decide(c, options) {
  if (options.every((p) => attacksOf(p.name).length)) {
    // Every candidate names its attacks: the blind reading alone decides.
    const r = await reading(c);
    const hits = options.filter((p) => attacksAgree(p, r));
    return hits.length === 1 ? hits[0] : hits.length ? 'ai_several_products' : 'ai_attacks_differ';
  }
  // Trainers, Energies, letters and type codes: the model chooses; a chosen product with attack
  // names must still agree with the blind reading.
  const ch = await choice(c, options);
  const p = options.find((o) => o.idProduct === Number(ch.match));
  if (!p) return 'ai_no_match';
  if (!(Number(ch.confidence) >= 0.8)) return 'ai_unsure';
  if (attacksOf(p.name).length && !attacksAgree(p, await reading(c))) return 'ai_attacks_differ';
  return p;
}
// In --holdout mode the AI is only asked about held-out cards, so its answers can be checked.
if (holdout) needAi.splice(0, needAi.length, ...needAi.filter(([c]) => truth.has(c.id)));
if (useAi && needAi.length) {
  if (!process.env.OLLAMA_API_KEY) throw Error('--ai needs OLLAMA_API_KEY');
  const queue = needAi.slice(0, aiLimit);
  let done = 0;
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const [c, options] = job;
      try {
        const v = await decide(c, options);
        if (typeof v === 'string') {
          miss(v, c);
          // The model's own choice, if it named a candidate, is the likeliest.
          const ch = answers['choose|' + c.id + '|' + model + '|' + options.map((p) => p.idProduct).join(',')];
          offer(c, options, 'ai', Number(ch?.match) || null);
        }
        else {
          mapping[c.id] = [v.idProduct, 'ai'];
          stats.ai++;
        }
      } catch (e) {
        miss('ai_error', c, e.message);
        offer(c, options, 'ai');
      }
      if (++done % 20 === 0) {
        writeFileSync(answersPath, JSON.stringify(answers));
        console.error('ai', done, '/', Math.min(needAi.length, aiLimit));
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  writeFileSync(answersPath, JSON.stringify(answers));
  for (const [c, options] of needAi.slice(aiLimit)) {
    miss('ai_not_asked', c);
    offer(c, options, 'name');
  }
} else
  for (const [c, options] of needAi) {
    miss('ai_not_asked', c);
    offer(c, options, 'name');
  }

// TCGdex IDs of cards that only Cardmarket would price: where the expansion has a product of the
// same name with other attacks, the blind reading must not point to that sibling (Hidden Fates
// Charizard-GX 9/68 carries the ID of the Shiny Vault SV49 in TCGdex).
const tcgplayer = new Set(
  db
    .prepare("SELECT DISTINCT p.card_id FROM prices v JOIN printings p ON p.id=v.printing_id WHERE v.source LIKE 'https://tcgcsv.com/%'")
    .all()
    .map((r) => r.card_id),
);
const stem = (p) => p.idExpansion + '|' + p.name.replace(/\s*\[[^\]]*\]/g, '').trim();
const stems = new Map();
for (const p of list.products) stems.set(stem(p), [...(stems.get(stem(p)) || []), p]);
const verify = Object.entries(mapping).filter(
  ([card, [id, via]]) =>
    via === 'tcgdex' &&
    !tcgplayer.has(card) &&
    images.get(card) &&
    products.has(id) &&
    attacksOf(products.get(id).name).length &&
    stems.get(stem(products.get(id))).some((q) => q.name !== products.get(id).name && attacksOf(q.name).length),
);
if (useAi && verify.length && !holdout) {
  const queue = [...verify];
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const [card, [id]] = job;
      try {
        const r = await reading(byId.get(card));
        if (attacksAgree(products.get(id), r)) continue;
        const other = stems.get(stem(products.get(id))).filter((q) => q.idProduct !== id && attacksAgree(q, r));
        if (other.length !== 1) continue;
        const want = other[0].idProduct;
        const holder = Object.keys(mapping).find((k) => k !== card && mapping[k][0] === want);
        if (!holder) {
          mapping[card] = [want, 'ai'];
          stats.tcgdex--;
          stats.ai++;
          note('tcgdex_corrected_by_ai', byId.get(card), products.get(id).name + ' → ' + other[0].name);
        } else if (images.get(holder) && attacksAgree(products.get(id), await reading(byId.get(holder)))) {
          // TCGdex swapped the two IDs (Charizard-GX 9/68 and SV49): both readings confirm the swap.
          stats[mapping[holder][1]]--;
          mapping[holder] = [id, 'ai'];
          mapping[card] = [want, 'ai'];
          stats.tcgdex--;
          stats.ai += 2;
          note('tcgdex_swapped_by_ai', byId.get(card), holder);
        } else {
          // The reading contradicts the ID and the right product is taken: no Cardmarket price.
          delete mapping[card];
          stats.tcgdex--;
          miss('tcgdex_contradicted', byId.get(card), products.get(id).name + ' vs ' + other[0].name);
          offer(byId.get(card), [want, id], 'contradicted', want);
        }
      } catch (e) {
        miss('ai_error', byId.get(card), e.message);
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  writeFileSync(answersPath, JSON.stringify(answers));
}
// The same printing at TCGplayer more than four times dearer or cheaper (from $5): a wrong product
// is likelier than such a gap, so Cardmarket stays out for that card.
const plainRow = (r) => !r.edition || /^(standard|regular)$/i.test(r.edition);
const printingsOf = db.prepare('SELECT id,variant,edition FROM printings WHERE card_id=?');
const usdOf = db.prepare(
  "SELECT amount FROM prices WHERE printing_id=? AND currency='USD' AND source LIKE 'https://tcgcsv.com/%' ORDER BY observed DESC,id DESC LIMIT 1",
);
for (const [card, [id, via]] of Object.entries(mapping)) {
  const trend = guide.get(id)?.trend;
  if (!(trend > 0) || !tcgplayer.has(card)) continue;
  const rows = printingsOf.all(card);
  const hits = rows.filter(plainRow).filter((r) => r.variant === 'Normal' || r.variant === 'Holo');
  const printing = hits.length === 1 ? hits[0] : rows.length === 1 ? rows[0] : null;
  const usd = printing && usdOf.get(printing.id)?.amount;
  if (!usd) continue;
  const eur = trend * 1.08; // rough EUR→USD, only for the size of the gap
  if (Math.max(usd, eur) >= 5 && Math.max(usd / eur, eur / usd) > 4) {
    delete mapping[card];
    stats[via]--;
    miss('price_disagrees_tcgplayer', byId.get(card), trend + ' EUR vs ' + usd + ' USD');
    const near = products.has(id) ? stems.get(stem(products.get(id))) || [] : [];
    offer(byId.get(card), [id, ...near], 'price_gap', id);
  }
}

// One product, one card: a product two cards picked is dropped for both (except TCGdex IDs).
const owners = new Map();
for (const [card, [id]] of Object.entries(mapping)) owners.set(id, [...(owners.get(id) || []), card]);
for (const [id, ids] of owners)
  if (ids.length > 1)
    for (const card of ids)
      if (mapping[card][1] !== 'tcgdex') {
        stats[mapping[card][1]]--;
        delete mapping[card];
        miss('product_claimed_twice', byId.get(card));
        offer(byId.get(card), [id], 'claimed_twice', id);
      }

if (holdout) {
  const right = {}, wrong = {};
  for (const [id, cm] of truth) {
    const m = mapping[id];
    if (!m) continue;
    (m[0] === cm ? right : wrong)[m[1]] = ((m[0] === cm ? right : wrong)[m[1]] || 0) + 1;
    if (m[0] !== cm && args.includes('--verbose')) console.error('wrong', id, byId.get(id)?.name, products.get(m[0])?.name, 'e' + products.get(m[0])?.idExpansion, '≠', products.get(cm)?.name, 'e' + products.get(cm)?.idExpansion, 'exp:', expansionsOf.get(byId.get(id)?.set_id), 'claimedTrue:', [...Object.entries(traits.cards)].filter(([k, t]) => t.cm?.includes(cm)).map(([k]) => k).join(','));
  }
  console.log(JSON.stringify({ held_out: truth.size, right, wrong, notes, unmatched }));
  process.exit(0);
}
const sorted = Object.fromEntries(Object.entries(mapping).sort(([a], [b]) => (a < b ? -1 : 1)));
const digest = createHash('sha256').update(JSON.stringify(sorted)).digest('hex').slice(0, 8);
const out = {
  version: 'cmids-' + new Date().toISOString().slice(0, 10) + '-' + digest,
  built: new Date().toISOString(),
  source: { products: PRODUCTS_URL, products_created: list.createdAt, traits: traits.version },
  ai: stats.ai ? { provider: 'Ollama Cloud', model, task: 'choice among listed Cardmarket products, attack names checked' } : null,
  stats: { cards: cards.length, mapped: Object.keys(sorted).length, ...stats },
  notes,
  unmatched,
  cards: sorted,
  candidates: Object.fromEntries(
    Object.entries(candidates)
      .filter(([card]) => !sorted[card])
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  ),
};
const target = join(root, 'data/cardmarket-ids.json.gz');
writeFileSync(target + '.partial', gzipSync(JSON.stringify(out)));
renameSync(target + '.partial', target);
// Names of all Cardmarket singles, for the card detail (candidates and the matched product).
const names = {
  version: 'cmprod-' + String(list.createdAt).slice(0, 10),
  created: list.createdAt,
  source: PRODUCTS_URL,
  products: list.products.map((p) => [p.idProduct, p.name, p.idExpansion]),
};
writeFileSync(join(root, 'data/cardmarket-products.json.gz.partial'), gzipSync(JSON.stringify(names)));
renameSync(join(root, 'data/cardmarket-products.json.gz.partial'), join(root, 'data/cardmarket-products.json.gz'));
if (opt('--report')) writeFileSync(opt('--report'), report.map((r) => r.join('\t')).join('\n') + '\n');
console.log(JSON.stringify({ version: out.version, stats: out.stats, notes, unmatched, candidates: Object.keys(out.candidates).length, ai_queue: needAi.length, verified: verify.length }));
